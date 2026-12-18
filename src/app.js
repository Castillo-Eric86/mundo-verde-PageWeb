import crypto from "node:crypto";
import { createDummyHash, hashPassword, RateLimiter, SessionManager, verifyPassword } from "./auth.js";
import { collaborationsToCsv } from "./csv.js";
import {
  applySecurityHeaders,
  getClientIp,
  HttpError,
  isSameOriginRequest,
  parseCookies,
  readJsonBody,
  sendJson,
  serializeCookie,
} from "./security.js";
import { createStaticHandler } from "./static.js";
import {
  validateCampaign,
  validateCollaboration,
  validateCollaborationStatus,
  validateLogin,
  validatePasswordChange,
} from "./validate.js";

// Nombre de la cookie de sesión y formato de los identificadores (UUID v4).
const SESSION_COOKIE = "mv_session";
const UUID_PATTERN = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";

// Límites de intentos de inicio de sesión: por cuenta e IP, y global por cuenta
// (así un ataque distribuido desde muchas IP también queda frenado).
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_PER_ACCOUNT = 5;
const LOGIN_MAX_PER_IP = 20;
const LOGIN_MAX_PER_ACCOUNT_GLOBAL = 20;
// Evita acumular verificaciones de scrypt aunque se usen distintas cuentas e IP.
const MAX_CONCURRENT_PASSWORD_OPERATIONS = 4;

// Límite de envíos del formulario público de colaboración por conexión.
const COLLAB_WINDOW_MS = 10 * 60 * 1000;
const COLLAB_MAX_PER_IP = 8;

// Límite de intentos fallidos al cambiar la contraseña desde el panel.
const PASSWORD_CHANGE_WINDOW_MS = 15 * 60 * 1000;
const PASSWORD_CHANGE_MAX_ATTEMPTS = 10;

/** Datos públicos de un usuario: nunca se expone el hash de la contraseña. */
function publicUser(user) {
  return { username: user.username, displayName: user.displayName, role: user.role };
}

/** Datos públicos de una campaña: omite campos internos si los hubiera. */
function publicCampaign(campaign) {
  return {
    id: campaign.id,
    title: campaign.title,
    description: campaign.description,
    createdAt: campaign.createdAt,
    updatedAt: campaign.updatedAt,
  };
}

/** Convierte segundos en un texto legible para el encabezado Retry-After. */
function minutesText(seconds) {
  const minutes = Math.max(1, Math.ceil(seconds / 60));
  return minutes === 1 ? "1 minuto" : `${minutes} minutos`;
}

/**
 * Decodifica el pathname una sola vez y devuelve los segmentos no vacíos.
 * Se usa para reconocer el panel aunque llegue como /%61dmin.html, /admin.html/
 * o //admin.html, y que la protección no dependa de cómo se escribió la URL.
 */
function decodedSegments(pathname) {
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return { decoded: null, segments: null };
  }
  const segments = decoded.split("/").filter((segment) => segment.length > 0);
  return { decoded, segments };
}

/**
 * Crea la aplicación HTTP (sin abrir el puerto, para poder probarla).
 * Devuelve el handler, las sesiones y el limitador de intentos.
 */
export async function createApp({ config, store }) {
  const sessions = new SessionManager({ ttlMs: config.sessionTtlMs });
  const limiter = new RateLimiter();
  const staticFiles = createStaticHandler({ publicDir: config.publicDir });
  const dummyHash = await createDummyHash();

  /** Arma la cookie de sesión con HttpOnly, SameSite=Strict y Secure según entorno. */
  function sessionCookie(token) {
    return serializeCookie(SESSION_COOKIE, token, {
      maxAge: Math.floor(config.sessionTtlMs / 1000),
      httpOnly: true,
      secure: config.cookieSecure,
      sameSite: "Strict",
      path: "/",
    });
  }

  /** Cookie vencida que borra la sesión del navegador al cerrar sesión. */
  function clearSessionCookie() {
    return serializeCookie(SESSION_COOKIE, "", {
      maxAge: 0,
      httpOnly: true,
      secure: config.cookieSecure,
      sameSite: "Strict",
      path: "/",
    });
  }

  /**
   * Resuelve la sesión de la solicitud a partir de la cookie.
   * Descarta sesiones vencidas, de usuarios inexistentes o anteriores a un
   * cambio de contraseña. Devuelve { token, session, user } (session/user null si no hay).
   */
  function getSessionContext(req) {
    const cookies = parseCookies(req);
    const token = cookies[SESSION_COOKIE] || null;
    const session = token ? sessions.get(token) : null;
    if (!session) return { token, session: null, user: null };

    const user = store.findUserById(session.userId);
    if (!user) {
      sessions.destroy(token);
      return { token, session: null, user: null };
    }

    // Un cambio de contraseña invalida las sesiones emitidas antes de ese momento.
    if (user.passwordChangedAt && Date.parse(user.passwordChangedAt) > session.createdAt) {
      sessions.destroy(token);
      return { token, session: null, user: null };
    }

    return { token, session, user };
  }

  /**
   * Exige una sesión válida y, si `csrf` es true, un token CSRF válido.
   * Con `admin: true` además verifica que la cuenta tenga rol de administración.
   * Compara los tokens en tiempo constante y por longitud de bytes para evitar
   * tanto fugas de información como errores con caracteres Unicode.
   */
  function requireAuth(req, { csrf = false, admin = false } = {}) {
    const context = getSessionContext(req);
    if (!context.session || !context.user) {
      throw new HttpError(401, "Tu sesión expiró o no iniciaste sesión.");
    }
    // Solo las cuentas con rol de administración pueden gestionar datos privados.
    if (admin && context.user.role !== "admin") {
      throw new HttpError(403, "Tu cuenta no tiene permisos para realizar esta acción.");
    }
    if (csrf) {
      const provided = req.headers["x-csrf-token"];
      const expectedBuffer = Buffer.from(context.session.csrfToken, "utf8");
      const providedBuffer = typeof provided === "string" ? Buffer.from(provided, "utf8") : null;
      const valid =
        providedBuffer !== null &&
        providedBuffer.length === expectedBuffer.length &&
        crypto.timingSafeEqual(providedBuffer, expectedBuffer);
      if (!valid) {
        throw new HttpError(403, "Token de seguridad inválido. Recargá la página e intentá nuevamente.");
      }
    }
    return context;
  }

  /** Reserva el cupo antes de enviar trabajo de contraseñas al pool de Node. */
  function reservePasswordWork(res, rules, message) {
    const reservation = limiter.reserve(rules, MAX_CONCURRENT_PASSWORD_OPERATIONS);
    if (reservation.release) return reservation.release;
    const { retryAfter } = reservation;
    res.setHeader("Retry-After", String(retryAfter));
    const delay = retryAfter === 1 ? "un segundo" : minutesText(retryAfter);
    throw new HttpError(429, `${message} Probá nuevamente en ${delay}.`);
  }

  /**
   * Inicia sesión con usuario y contraseña.
   * Aplica límites de intentos, iguala tiempos para usuarios inexistentes,
   * renueva la sesión (evita fijación) y devuelve el token CSRF de la sesión nueva.
   */
  async function handleLogin(req, res) {
    const body = await readJsonBody(req);
    const parsed = validateLogin(body);
    if (!parsed.ok) {
      throw new HttpError(400, "Revisá los datos ingresados.", { fields: parsed.fields });
    }

    const { username, password } = parsed.data;
    const ip = getClientIp(req, config);
    const ipKey = `login:ip:${ip}`;
    const accountKey = `login:account:${ip}:${username}`;
    const globalAccountKey = `login:account-global:${username}`;

    const rules = [
      { key: ipKey, limit: LOGIN_MAX_PER_IP, windowMs: LOGIN_WINDOW_MS },
      { key: accountKey, limit: LOGIN_MAX_PER_ACCOUNT, windowMs: LOGIN_WINDOW_MS },
      { key: globalAccountKey, limit: LOGIN_MAX_PER_ACCOUNT_GLOBAL, windowMs: LOGIN_WINDOW_MS },
    ];
    const release = reservePasswordWork(res, rules, "Demasiados intentos de inicio de sesión.");
    let user;
    try {
      user = store.findUserByUsername(username);
      // La verificación también tiene un costo cuando el usuario no existe.
      const valid = await verifyPassword(password, user?.passwordHash ?? dummyHash);
      const current = user && store.findUserById(user.id);
      if (!valid || !current || current.passwordHash !== user.passwordHash) {
        for (const { key, limit, windowMs } of rules) limiter.hit(key, limit, windowMs);
        throw new HttpError(401, "Usuario o contraseña incorrectos.");
      }
      user = current;
      // Un acceso válido limpia los fallos de la cuenta. Los de la IP se conservan.
      limiter.reset(accountKey);
      limiter.reset(globalAccountKey);
    } finally {
      release();
    }

    // Evitar fijación de sesión: cualquier sesión previa del navegador se descarta.
    const previous = getSessionContext(req);
    if (previous.token) sessions.destroy(previous.token);

    const { token, session } = sessions.create(user.id);
    res.setHeader("Set-Cookie", sessionCookie(token));
    return sendJson(res, 200, { ok: true, user: publicUser(user), csrfToken: session.csrfToken });
  }

  /**
   * Cambia la contraseña de la cuenta autenticada.
   * Verifica la contraseña actual, limita intentos fallidos, guarda el hash nuevo,
   * cierra todas las sesiones de la cuenta y emite una sesión nueva para este navegador.
   */
  async function handleChangePassword(req, res) {
    const context = requireAuth(req, { csrf: true });
    const body = await readJsonBody(req);
    const parsed = validatePasswordChange(body);
    if (!parsed.ok) {
      throw new HttpError(400, "Revisá los datos ingresados.", { fields: parsed.fields });
    }

    const { currentPassword, newPassword } = parsed.data;
    const passwordKey = `password-change:${context.user.id}`;
    const rules = [{ key: passwordKey, limit: PASSWORD_CHANGE_MAX_ATTEMPTS, windowMs: PASSWORD_CHANGE_WINDOW_MS }];
    const release = reservePasswordWork(res, rules, "Demasiados intentos de cambio de contraseña.");
    let updatedUser;
    try {
      const valid = await verifyPassword(currentPassword, context.user.passwordHash);
      if (!valid) {
        limiter.hit(passwordKey, PASSWORD_CHANGE_MAX_ATTEMPTS, PASSWORD_CHANGE_WINDOW_MS);
        throw new HttpError(400, "La contraseña actual no es correcta.", {
          fields: { currentPassword: "La contraseña actual no es correcta." },
        });
      }

      const passwordHash = await hashPassword(newPassword);
      requireAuth(req, { csrf: true });
      const now = new Date().toISOString();
      updatedUser = store.updateUser(
        context.user.id,
        { passwordHash, passwordChangedAt: now, updatedAt: now },
        { expectedPasswordHash: context.user.passwordHash },
      );
      if (!updatedUser) throw new HttpError(401, "La cuenta cambió. Iniciá sesión nuevamente.");
      limiter.reset(passwordKey);
    } finally {
      release();
    }

    // Se cierran todas las sesiones de la cuenta y se emite una nueva para este navegador.
    sessions.destroyByUserId(context.user.id);
    const { token, session } = sessions.create(context.user.id);
    res.setHeader("Set-Cookie", sessionCookie(token));
    return sendJson(res, 200, {
      ok: true,
      csrfToken: session.csrfToken,
      user: publicUser(updatedUser),
      message: "Contraseña actualizada correctamente.",
    });
  }

  /**
   * Resuelve todas las rutas de la API bajo /api/.
   * Los métodos que modifican datos exigen mismo origen (y, salvo el login, sesión + CSRF).
   */
  async function handleApi(req, res, url) {
    const pathname = url.pathname;
    const method = req.method || "GET";

    // Las respuestas de la API no deben indexarse en buscadores.
    res.setHeader("X-Robots-Tag", "noindex, nofollow");

    // Verificación de mismo origen para peticiones que no son de solo lectura.
    if (!["GET", "HEAD"].includes(method) && !isSameOriginRequest(req)) {
      throw new HttpError(403, "Origen de la solicitud no permitido.");
    }

    if (pathname === "/api/health" && method === "GET") {
      return sendJson(res, 200, { ok: true, service: "mundo-verde" });
    }

    /* ------------------------------- Sesión ------------------------------- */

    if (pathname === "/api/session" && method === "GET") {
      const context = getSessionContext(req);
      if (!context.session) return sendJson(res, 200, { authenticated: false });
      return sendJson(res, 200, {
        authenticated: true,
        user: publicUser(context.user),
        csrfToken: context.session.csrfToken,
      });
    }

    if (pathname === "/api/auth/login" && method === "POST") {
      return handleLogin(req, res);
    }

    if (pathname === "/api/auth/logout" && method === "POST") {
      const context = requireAuth(req, { csrf: true });
      sessions.destroy(context.token);
      res.setHeader("Set-Cookie", clearSessionCookie());
      return sendJson(res, 200, { ok: true });
    }

    if (pathname === "/api/auth/change-password" && method === "POST") {
      return handleChangePassword(req, res);
    }

    /* ------------------------------ Campañas ------------------------------ */

    if (pathname === "/api/campaigns" && method === "GET") {
      return sendJson(res, 200, { campaigns: store.listCampaigns().map(publicCampaign) });
    }

    if (pathname === "/api/admin/campaigns" && method === "POST") {
      requireAuth(req, { csrf: true, admin: true });
      const body = await readJsonBody(req);
      const parsed = validateCampaign(body);
      if (!parsed.ok) {
        throw new HttpError(400, "Revisá los datos de la campaña.", { fields: parsed.fields });
      }
      const campaign = store.createCampaign(parsed.data);
      return sendJson(res, 201, { ok: true, campaign: publicCampaign(campaign) });
    }

    const campaignMatch = new RegExp(`^/api/admin/campaigns/(${UUID_PATTERN})$`).exec(pathname);
    if (campaignMatch && method === "PUT") {
      requireAuth(req, { csrf: true, admin: true });
      const body = await readJsonBody(req);
      const parsed = validateCampaign(body);
      if (!parsed.ok) {
        throw new HttpError(400, "Revisá los datos de la campaña.", { fields: parsed.fields });
      }
      const campaign = store.updateCampaign(campaignMatch[1], parsed.data);
      if (!campaign) throw new HttpError(404, "La campaña no existe o ya fue eliminada.");
      return sendJson(res, 200, { ok: true, campaign: publicCampaign(campaign) });
    }

    if (campaignMatch && method === "DELETE") {
      requireAuth(req, { csrf: true, admin: true });
      const deleted = store.deleteCampaign(campaignMatch[1]);
      if (!deleted) throw new HttpError(404, "La campaña no existe o ya fue eliminada.");
      return sendJson(res, 200, { ok: true });
    }

    /* --------------------------- Colaboraciones --------------------------- */

    if (pathname === "/api/collaborations" && method === "POST") {
      const body = await readJsonBody(req);

      // Campo trampa (honeypot): las personas no lo ven, los bots suelen completarlo.
      // Se responde como si se hubiera guardado, pero no se toca la base.
      if (typeof body.website === "string" && body.website.trim() !== "") {
        return sendJson(res, 201, {
          ok: true,
          reference: "MV-000000",
          message: "Recibimos tu propuesta de colaboración.",
        });
      }

      // El límite se aplica antes de validar para frenar también envíos inválidos masivos.
      const ip = getClientIp(req, config);
      const limitState = limiter.hit(`collab:ip:${ip}`, COLLAB_MAX_PER_IP, COLLAB_WINDOW_MS);
      if (limitState.limited) {
        res.setHeader("Retry-After", String(limitState.retryAfter));
        throw new HttpError(
          429,
          `Recibimos muchas solicitudes desde tu conexión. Probá nuevamente en ${minutesText(limitState.retryAfter)}.`,
        );
      }

      const parsed = validateCollaboration(body);
      if (!parsed.ok) {
        throw new HttpError(400, "Revisá los datos del formulario.", { fields: parsed.fields });
      }

      const created = store.createCollaboration(parsed.data);
      return sendJson(res, 201, {
        ok: true,
        reference: created.reference,
        message: "Recibimos tu propuesta de colaboración.",
      });
    }

    if (pathname === "/api/admin/collaborations" && method === "GET") {
      requireAuth(req, { admin: true });
      return sendJson(res, 200, { collaborations: store.listCollaborations() });
    }

    if (pathname === "/api/admin/collaborations.csv" && method === "GET") {
      requireAuth(req, { admin: true });
      const csv = collaborationsToCsv(store.listCollaborations());
      const body = Buffer.from(csv, "utf8");
      const date = new Date().toISOString().slice(0, 10);
      res.writeHead(200, {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="mundo-verde-colaboraciones-${date}.csv"`,
        "Content-Length": body.length,
        "Cache-Control": "no-store",
      });
      return res.end(req.method === "HEAD" ? undefined : body);
    }

    const collaborationMatch = new RegExp(`^/api/admin/collaborations/(${UUID_PATTERN})$`).exec(pathname);
    if (collaborationMatch && method === "PATCH") {
      requireAuth(req, { csrf: true, admin: true });
      const body = await readJsonBody(req);
      const parsed = validateCollaborationStatus(body);
      if (!parsed.ok) {
        throw new HttpError(400, "Revisá los datos enviados.", { fields: parsed.fields });
      }
      const collaboration = store.updateCollaborationStatus(collaborationMatch[1], parsed.data.status);
      if (!collaboration) throw new HttpError(404, "La solicitud no existe o ya fue eliminada.");
      return sendJson(res, 200, { ok: true, collaboration });
    }

    if (collaborationMatch && method === "DELETE") {
      requireAuth(req, { csrf: true, admin: true });
      const deleted = store.deleteCollaboration(collaborationMatch[1]);
      if (!deleted) throw new HttpError(404, "La solicitud no existe o ya fue eliminada.");
      return sendJson(res, 200, { ok: true });
    }

    throw new HttpError(404, "Recurso no encontrado.");
  }

  /**
   * Manejador HTTP principal: aplica cabeceras de seguridad, deriva /api/ a la API
   * y sirve el resto de los archivos estáticos, protegiendo el panel en el servidor.
   */
  async function handle(req, res) {
    applySecurityHeaders(res, { production: config.production });

    let url;
    try {
      url = new URL(req.url || "/", "http://localhost");
    } catch {
      res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Solicitud inválida.");
      return;
    }

    if (url.pathname === "/api" || url.pathname.startsWith("/api/")) {
      try {
        await handleApi(req, res, url);
      } catch (error) {
        if (res.headersSent) {
          res.destroy();
          return;
        }
        if (error instanceof HttpError) {
          // Si el cuerpo superaba el límite, se termina de descartar la solicitud.
          if (error.status === 413 && !req.complete) req.resume();
          sendJson(res, error.status, { ok: false, error: error.message, ...error.extra });
          return;
        }
        console.error("[Mundo Verde] Error interno en API:", error);
        sendJson(res, 500, { ok: false, error: "Ocurrió un error interno. Intentá nuevamente más tarde." });
      }
      return;
    }

    try {
      // El panel de administración está protegido en el servidor, no solo en el navegador.
      // Se comparan los segmentos ya decodificados para cubrir variantes como
      // /%61dmin.html, /admin%2ehtml, /admin.html/ o /%2fadmin.html.
      const { decoded, segments } = decodedSegments(url.pathname);
      const isAdminPath =
        decoded !== null &&
        !decoded.includes("\0") &&
        !decoded.includes("\\") &&
        segments.length === 1 &&
        (segments[0] === "admin" || segments[0] === "admin.html");

      if (isAdminPath) {
        res.setHeader("X-Robots-Tag", "noindex, nofollow");
        const context = getSessionContext(req);
        if (!context.session) {
          res.writeHead(302, { Location: "/acceso.html", "Cache-Control": "no-store" });
          res.end();
          return;
        }
        if (decoded !== "/admin.html") {
          res.writeHead(302, { Location: "/admin.html", "Cache-Control": "no-store" });
          res.end();
          return;
        }
        staticFiles.serve(req, res, "/admin.html", { noStore: true });
        return;
      }

      // El resto de los pedidos se resuelve con el servidor de archivos estáticos,
      // que solo puede leer dentro de public/.
      staticFiles.serve(req, res, url.pathname);
    } catch (error) {
      console.error("[Mundo Verde] Error interno:", error);
      if (!res.headersSent) {
        res.writeHead(500, {
          "Content-Type": "text/plain; charset=utf-8",
          "Cache-Control": "no-store",
        });
        res.end("Ocurrió un error interno.");
      } else {
        res.destroy();
      }
    }
  }

  return { handler: handle, sessions, limiter };
}
