import net from "node:net";

/**
 * Error HTTP controlado: el mensaje y `extra` se devuelven al cliente en JSON.
 * Cualquier otro error se trata como 500 sin exponer detalles internos.
 */
export class HttpError extends Error {
  constructor(status, message, extra = {}) {
    super(message);
    this.name = "HttpError";
    this.status = status;
    this.extra = extra;
  }
}

/**
 * Política de seguridad de contenido (CSP) del sitio:
 * - Solo recursos propios (sin CDNs ni estilos/scripts inline).
 * - Solo se permiten iframes del mapa de Google y del video de YouTube.
 * - No se puede incrustar el sitio en otro origen ni enviar formularios afuera.
 */
export const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "font-src 'self'",
  "media-src 'self'",
  "connect-src 'self'",
  "frame-src https://www.google.com https://www.youtube-nocookie.com",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
].join("; ");

/**
 * Cabeceras de seguridad aplicadas a todas las respuestas.
 * La CSP no permite scripts, estilos ni manejadores inline.
 */
export function applySecurityHeaders(res, { production = false } = {}) {
  res.setHeader("Content-Security-Policy", CONTENT_SECURITY_POLICY);
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader(
    "Permissions-Policy",
    "accelerometer=(), camera=(), geolocation=(), gyroscope=(), magnetometer=(), microphone=(), payment=(), usb=()",
  );
  res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
  res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
  res.setHeader("X-XSS-Protection", "0");
  if (production) {
    res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  }
}

/** Envía una respuesta JSON sin caché (todas las respuestas de la API). */
export function sendJson(res, status, payload, headers = {}) {
  const body = Buffer.from(JSON.stringify(payload), "utf8");
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": body.length,
    "Cache-Control": "no-store",
    ...headers,
  });
  res.end(body);
}

/** Respuesta vacía (204 por defecto), útil para futuras rutas que no devuelven cuerpo. */
export function sendNoContent(res, status = 204, headers = {}) {
  res.writeHead(status, { "Cache-Control": "no-store", ...headers });
  res.end();
}

/** Respuesta de texto plano sin caché, con longitud explícita. */
export function sendText(res, status, text, headers = {}) {
  const body = Buffer.from(text, "utf8");
  res.writeHead(status, {
    "Content-Type": "text/plain; charset=utf-8",
    "Content-Length": body.length,
    "Cache-Control": "no-store",
    ...headers,
  });
  res.end(body);
}

/**
 * Verifica que una petición que modifica estado provenga del mismo origen.
 * Rechaza Sec-Fetch-Site de otro sitio (incluido "same-site", que es otro origen)
 * y exige que Origin (o, en su defecto, Referer) coincida con el Host.
 * Las herramientas que no mandan ninguno de esos encabezados (curl, pruebas)
 * quedan sujetas a JSON + CSRF.
 */
export function isSameOriginRequest(req) {
  // "same-site" también es otro origen (por ejemplo, un subdominio): se rechaza.
  const fetchSite = req.headers["sec-fetch-site"];
  if (typeof fetchSite === "string" && fetchSite && fetchSite !== "same-origin" && fetchSite !== "none") {
    return false;
  }

  // Sin Origin se usa Referer como respaldo; sin ninguno, lo valida JSON + CSRF.
  const source = req.headers.origin || req.headers.referer;
  if (!source) return true;

  try {
    const parsed = new URL(source);
    const host = String(req.headers.host || "").toLowerCase();
    return (
      (parsed.protocol === "http:" || parsed.protocol === "https:") &&
      parsed.host.toLowerCase() === host
    );
  } catch {
    return false;
  }
}

/**
 * Parsea el encabezado Cookie en un objeto sin prototipo.
 * Si un nombre se repite, se conserva la primera aparición; valores mal
 * codificados se dejan tal cual sin romper el resto.
 */
export function parseCookies(req) {
  const header = req.headers.cookie;
  const cookies = Object.create(null);
  if (typeof header !== "string" || header.length === 0) return cookies;

  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    const name = part.slice(0, eq).trim();
    if (!name || name in cookies) continue;
    let value = part.slice(eq + 1).trim();
    if (value.startsWith('"') && value.endsWith('"') && value.length >= 2) value = value.slice(1, -1);
    try {
      cookies[name] = decodeURIComponent(value);
    } catch {
      cookies[name] = value;
    }
  }
  return cookies;
}

/** Arma una cookie con Path, Max-Age/Expires, HttpOnly, Secure y SameSite. */
export function serializeCookie(name, value, options = {}) {
  const {
    maxAge,
    path = "/",
    secure = false,
    httpOnly = true,
    sameSite = "Strict",
  } = options;

  const parts = [`${name}=${encodeURIComponent(value)}`, `Path=${path}`];
  if (typeof maxAge === "number") {
    parts.push(`Max-Age=${Math.max(0, Math.floor(maxAge))}`);
    if (maxAge <= 0) parts.push("Expires=Thu, 01 Jan 1970 00:00:00 GMT");
  }
  if (httpOnly) parts.push("HttpOnly");
  if (secure) parts.push("Secure");
  parts.push(`SameSite=${sameSite}`);
  return parts.join("; ");
}

/** Limpia comillas, corchetes IPv6 y puertos IPv4; devuelve "" si no es una IP válida. */
function normalizeIp(value) {
  let candidate = String(value || "").trim().replace(/^"|"$/g, "");
  if (candidate.startsWith("[")) {
    const closing = candidate.indexOf("]");
    if (closing !== -1) candidate = candidate.slice(1, closing);
  } else if (candidate.split(":").length === 2 && net.isIP(candidate.split(":")[0]) === 4) {
    // IPv4 con puerto, por ejemplo "203.0.113.7:43210".
    candidate = candidate.split(":")[0];
  }
  return net.isIP(candidate) ? candidate : "";
}

/**
 * Obtiene la IP del cliente para los límites de intentos.
 * Detrás de un proxy confiable (TRUST_PROXY=1) toma la IP válida más a la
 * derecha de X-Forwarded-For; si no, usa la dirección del socket.
 */
export function getClientIp(req, { trustProxy = false } = {}) {
  if (trustProxy) {
    const forwarded = req.headers["x-forwarded-for"];
    if (typeof forwarded === "string" && forwarded.trim()) {
      // Se recorre desde la derecha: el proxy confiable agrega la IP real al final,
      // mientras que los valores anteriores podrían venir falseados por el cliente.
      const parts = forwarded.split(",");
      for (let index = parts.length - 1; index >= 0; index -= 1) {
        const candidate = normalizeIp(parts[index]);
        if (candidate) return candidate;
      }
    }
  }
  return req.socket.remoteAddress || "desconocida";
}

/**
 * Lee y parsea un cuerpo JSON con límite de tamaño (16 KB por defecto),
 * Content-Type application/json estricto y rechazo de arrays o valores primitivos.
 * Si se supera el límite se corta la lectura y se responde 413.
 */
export function readJsonBody(req, { limit = 16 * 1024 } = {}) {
  return new Promise((resolve, reject) => {
    const contentType = String(req.headers["content-type"] || "").split(";")[0].trim().toLowerCase();
    if (contentType !== "application/json") {
      req.resume();
      reject(new HttpError(415, "El contenido debe enviarse en formato JSON."));
      return;
    }

    const declared = Number.parseInt(req.headers["content-length"] || "0", 10);
    if (Number.isFinite(declared) && declared > limit) {
      req.resume();
      reject(new HttpError(413, "La solicitud es demasiado grande."));
      return;
    }

    // Se acumulan los fragmentos y se corta apenas se supera el máximo permitido.
    const chunks = [];
    let size = 0;
    let settled = false;

    // Quita los listeners para no dejar referencias cuando la lectura termina.
    const cleanup = () => {
      req.removeListener("data", onData);
      req.removeListener("end", onEnd);
      req.removeListener("error", onError);
      req.removeListener("aborted", onAborted);
    };

    // Acumula cada fragmento y rechaza en cuanto se pasa del límite.
    const onData = (chunk) => {
      if (settled) return;
      size += chunk.length;
      if (size > limit) {
        settled = true;
        cleanup();
        req.resume();
        reject(new HttpError(413, "La solicitud es demasiado grande."));
        return;
      }
      chunks.push(chunk);
    };

    // Con el cuerpo completo, parsea el JSON y exige que sea un objeto simple.
    const onEnd = () => {
      if (settled) return;
      settled = true;
      cleanup();
      if (size === 0) {
        reject(new HttpError(400, "El cuerpo de la solicitud está vacío."));
        return;
      }
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
          reject(new HttpError(400, "El cuerpo de la solicitud debe ser un objeto JSON."));
          return;
        }
        resolve(parsed);
      } catch {
        reject(new HttpError(400, "El cuerpo de la solicitud no es un JSON válido."));
      }
    };

    // Errores de red o solicitudes cortadas por el cliente.
    const onError = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new HttpError(400, "No se pudo leer la solicitud."));
    };

    // La conexión se cerró antes de terminar de enviar el cuerpo.
    const onAborted = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new HttpError(400, "La solicitud fue interrumpida."));
    };

    req.on("data", onData);
    req.on("end", onEnd);
    req.on("error", onError);
    req.on("aborted", onAborted);
  });
}
