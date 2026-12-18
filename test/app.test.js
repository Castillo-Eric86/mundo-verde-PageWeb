import assert from "node:assert/strict";
import crypto from "node:crypto";
import { test } from "node:test";
import { hashPassword } from "../src/auth.js";
import { Store } from "../src/store.js";
import { ADMIN, login, request, startTestServer } from "./helpers.js";

async function withServer(fn, overrides) {
  const server = await startTestServer(overrides);
  try {
    await fn(server);
  } finally {
    await server.close();
  }
}

test("las respuestas incluyen cabeceras de seguridad", async () => {
  await withServer(async ({ baseUrl }) => {
    const result = await request(baseUrl, "/");
    const csp = result.headers.get("content-security-policy") || "";
    assert.equal(result.status, 200);
    assert.ok(csp.includes("default-src 'self'"));
    assert.ok(csp.includes("frame-ancestors 'none'"));
    assert.ok(csp.includes("script-src 'self'"));
    assert.equal(result.headers.get("x-content-type-options"), "nosniff");
    assert.equal(result.headers.get("x-frame-options"), "DENY");
    assert.equal(result.headers.get("referrer-policy"), "strict-origin-when-cross-origin");
    assert.ok((result.headers.get("permissions-policy") || "").includes("camera=()"));
    assert.equal(result.headers.get("cross-origin-opener-policy"), "same-origin");
    assert.equal(result.headers.get("x-powered-by"), null);
    assert.equal(result.headers.get("strict-transport-security"), null, "HSTS solo en producción HTTPS");
  });
});

test("sirve las páginas públicas", async () => {
  await withServer(async ({ baseUrl }) => {
    for (const page of ["/", "/index.html", "/quierocolaborar.html", "/acceso.html", "/css/styles.css", "/js/common.js", "/js/acceso.js"]) {
      const result = await request(baseUrl, page);
      assert.equal(result.status, 200, `debería responder 200 en ${page}`);
    }
    const index = await request(baseUrl, "/");
    assert.ok(index.text.includes("Mundo Verde"));
    assert.ok(!index.text.includes("44884434"), "no deben quedar rutas absolutas viejas");
  });
});

test("sirve formularios POST con el botón de envío deshabilitado al cargar", async () => {
  await withServer(async ({ baseUrl }) => {
    const session = await login(baseUrl);
    const pages = [
      ["/acceso.html", ["loginForm"], ["loginSubmit"]],
      ["/quierocolaborar.html", ["colaborarForm"], ["submitBtn"]],
      ["/admin.html", ["campaignForm", "passwordForm"], ["campaignSubmitBtn", "passwordSubmitBtn"]],
    ];
    for (const [page, forms, buttons] of pages) {
      const result = await request(baseUrl, page, { cookie: session.cookie });
      assert.equal(result.status, 200);
      for (const form of forms) {
        assert.match(result.text, new RegExp(`<form\\b[^>]*id="${form}"[^>]*method="post"`));
      }
      for (const button of buttons) {
        assert.match(result.text, new RegExp(`<button\\b[^>]*id="${button}"[^>]*\\bdisabled\\b`));
      }
    }
  });
});

test("bloquea recorrido de directorios y archivos sensibles", async () => {
  await withServer(async ({ baseUrl }) => {
    const attempts = [
      "/%2e%2e/%2e%2e/etc/passwd",
      "/..%2f..%2fpackage.json",
      "/%2e%2e/src/app.js",
      "/.env",
      "/.git/config",
      "/server.js",
      "/package.json",
      "/js/..%2f..%2fserver.js",
    ];
    for (const attempt of attempts) {
      const result = await request(baseUrl, attempt);
      assert.equal(result.status, 404, `debería responder 404 en ${attempt}`);
    }
  });
});

test("devuelve 404 con la página personalizada también en rutas anidadas", async () => {
  await withServer(async ({ baseUrl }) => {
    const result = await request(baseUrl, "/pagina-inexistente.html");
    assert.equal(result.status, 404);
    assert.ok(result.text.includes("no existe"));

    const nested = await request(baseUrl, "/seccion/que-no/existe");
    assert.equal(nested.status, 404);
    assert.ok(nested.text.includes("no existe"));
    assert.ok(nested.text.includes('href="/css/styles.css"'), "los recursos del 404 deben ser absolutos");
  });
});

test("soporta cabeceras de rango y compresión para archivos estáticos", async () => {
  await withServer(async ({ baseUrl }) => {
    const partial = await request(baseUrl, "/css/styles.css", { headers: { Range: "bytes=0-9" } });
    assert.equal(partial.status, 206);
    assert.match(partial.headers.get("content-range") || "", /^bytes 0-9\/\d+$/);
    assert.equal(partial.text.length, 10);

    const invalid = await request(baseUrl, "/css/styles.css", { headers: { Range: "bytes=999999999-" } });
    assert.equal(invalid.status, 416);

    const compressed = await request(baseUrl, "/index.html", { headers: { "Accept-Encoding": "gzip" } });
    assert.equal(compressed.headers.get("content-encoding"), "gzip");

    const brotli = await request(baseUrl, "/css/styles.css", { headers: { "Accept-Encoding": "br, gzip" } });
    assert.equal(brotli.status, 200);
    assert.equal(brotli.headers.get("content-encoding"), "br");
    assert.match(brotli.headers.get("vary") || "", /Accept-Encoding/i);
    assert.ok(brotli.text.includes("--forest-950"), "el cuerpo descomprimido debe conservar el CSS");

    const prefersBrotli = await request(baseUrl, "/js/common.js", {
      headers: { "Accept-Encoding": "gzip;q=0.5, br;q=0.9" },
    });
    assert.equal(prefersBrotli.headers.get("content-encoding"), "br");

    const prefersGzip = await request(baseUrl, "/js/common.js", {
      headers: { "Accept-Encoding": "gzip;q=0.9, br;q=0.5" },
    });
    assert.equal(prefersGzip.headers.get("content-encoding"), "gzip");

    const noCompression = await request(baseUrl, "/css/styles.css", {
      headers: { "Accept-Encoding": "br;q=0, gzip;q=0" },
    });
    assert.equal(noCompression.status, 200);
    assert.equal(noCompression.headers.get("content-encoding"), null);

    const gzipFallback = await request(baseUrl, "/css/styles.css", {
      headers: { "Accept-Encoding": "br;q=0, gzip" },
    });
    assert.equal(gzipFallback.headers.get("content-encoding"), "gzip");

    const cached = await request(baseUrl, "/css/styles.css");
    const etag = cached.headers.get("etag");
    assert.equal(cached.headers.get("vary"), "Accept-Encoding");
    const revalidated = await request(baseUrl, "/css/styles.css", { headers: { "If-None-Match": etag } });
    assert.equal(revalidated.status, 304);

    const listed = await request(baseUrl, "/css/styles.css", {
      headers: { "If-None-Match": `"otro-etag", ${etag}` },
    });
    assert.equal(listed.status, 304);

    const repeatedGzip = await request(baseUrl, "/css/styles.css", { headers: { "Accept-Encoding": "gzip" } });
    assert.equal(repeatedGzip.status, 200);
    assert.equal(repeatedGzip.headers.get("content-encoding"), "gzip");

    const head = await request(baseUrl, "/css/styles.css", { method: "HEAD" });
    assert.equal(head.status, 200);
    assert.equal(head.text, "", "HEAD no debe devolver cuerpo");
    assert.ok(Number(head.headers.get("content-length")) > 0);

    const notFound = await request(baseUrl, "/no-existe.html", { headers: { "If-None-Match": "*" } });
    assert.equal(notFound.status, 404, "un 404 no debe convertirse en 304 por ETag");

    const badEncoding = await request(baseUrl, "/%E0%A4%A");
    assert.equal(badEncoding.status, 400);
  });
});

test("el inicio de sesión exige JSON y credenciales válidas", async () => {
  await withServer(async ({ baseUrl }) => {
    const wrongType = await request(baseUrl, "/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ username: ADMIN.username, password: ADMIN.password }),
      headers: { "Content-Type": "text/plain" },
    });
    assert.equal(wrongType.status, 415);

    const badJson = await request(baseUrl, "/api/auth/login", {
      method: "POST",
      body: "{no es json",
      headers: { "Content-Type": "application/json" },
    });
    assert.equal(badJson.status, 400);

    const wrong = await login(baseUrl, { username: ADMIN.username, password: "incorrecta" });
    assert.equal(wrong.status, 401);
    assert.match(wrong.json.error, /Usuario o contraseña incorrectos/);

    const unknown = await login(baseUrl, { username: "fantasma", password: "incorrecta" });
    assert.equal(unknown.status, 401);
    assert.equal(unknown.json.error, wrong.json.error, "no debe revelar si el usuario existe");
  });
});

test("inicia sesión con cookie HttpOnly y SameSite=Strict", async () => {
  await withServer(async ({ baseUrl }) => {
    const result = await login(baseUrl);
    assert.equal(result.status, 200);
    assert.equal(result.json.user.username, ADMIN.username);
    assert.ok(result.csrfToken);

    const setCookie = result.setCookie || "";
    assert.match(setCookie, /mv_session=/);
    assert.match(setCookie, /HttpOnly/i);
    assert.match(setCookie, /SameSite=Strict/i);
    assert.match(setCookie, /Path=\//i);
    assert.doesNotMatch(setCookie, /Secure/i, "en desarrollo sin HTTPS no debe marcarse Secure");
    assert.ok(!setCookie.includes(ADMIN.password));

    const session = await request(baseUrl, "/api/session", { cookie: result.cookie });
    assert.equal(session.status, 200);
    assert.equal(session.json.authenticated, true);
    assert.equal(session.json.user.username, ADMIN.username);

    const anonymous = await request(baseUrl, "/api/session");
    assert.deepEqual(anonymous.json, { authenticated: false });
  });
});

test("un restablecimiento externo de contraseña se aplica sin reiniciar e invalida sesiones", async () => {
  await withServer(async ({ baseUrl, config }) => {
    const session = await login(baseUrl);
    assert.equal(session.status, 200);
    const before = await request(baseUrl, "/api/session", { cookie: session.cookie });
    assert.equal(before.json.authenticated, true);

    // Simula lo que hace scripts/reset-password.js mientras el servidor está encendido.
    const external = new Store(config.dataFile).load();
    const user = external.findUserByUsername(ADMIN.username);
    const now = new Date(Date.now() + 1000).toISOString();
    external.updateUser(user.id, {
      passwordHash: await hashPassword("NuevaClaveExterna123"),
      passwordChangedAt: now,
      updatedAt: now,
    });

    const invalidated = await request(baseUrl, "/api/session", { cookie: session.cookie });
    assert.deepEqual(invalidated.json, { authenticated: false });

    const oldLogin = await login(baseUrl, { username: ADMIN.username, password: ADMIN.password });
    assert.equal(oldLogin.status, 401);

    const newLogin = await login(baseUrl, { username: ADMIN.username, password: "NuevaClaveExterna123" });
    assert.equal(newLogin.status, 200);
  });
});

test("el panel de administración está protegido en el servidor", async () => {
  await withServer(async ({ baseUrl }) => {
    const anonymous = await request(baseUrl, "/admin.html");
    assert.equal(anonymous.status, 302);
    assert.equal(anonymous.headers.get("location"), "/acceso.html");

    const anonymousSlash = await request(baseUrl, "/admin/");
    assert.equal(anonymousSlash.status, 302);
    assert.equal(anonymousSlash.headers.get("location"), "/acceso.html");

    const session = await login(baseUrl);
    const authorized = await request(baseUrl, "/admin.html", { cookie: session.cookie });
    assert.equal(authorized.status, 200);
    assert.ok(authorized.text.includes("Panel de gestión"));

    const adminAlias = await request(baseUrl, "/admin", { cookie: session.cookie });
    assert.equal(adminAlias.status, 302);
    assert.equal(adminAlias.headers.get("location"), "/admin.html");
  });
});

test("la protección del panel no se puede saltar con variantes codificadas de la URL", async () => {
  await withServer(async ({ baseUrl }) => {
    const variants = [
      "/%61dmin.html",
      "/admin%2ehtml",
      "/admin%2Ehtml",
      "/admin.html/",
      "/%2fadmin.html",
      "/%2F%2Fadmin.html",
    ];

    for (const variant of variants) {
      const anonymous = await request(baseUrl, variant);
      assert.equal(anonymous.status, 302, `${variant} sin sesión debe redirigir al acceso`);
      assert.equal(anonymous.headers.get("location"), "/acceso.html");
      assert.ok(!anonymous.text.includes("Panel de gestión"), `${variant} no debe filtrar el panel`);
    }

    const session = await login(baseUrl);
    for (const variant of variants) {
      const authorized = await request(baseUrl, variant, { cookie: session.cookie });
      if (authorized.status === 302) {
        assert.equal(authorized.headers.get("location"), "/admin.html", `${variant} debe normalizar a /admin.html`);
      } else {
        assert.equal(authorized.status, 200, `${variant} con sesión debe servir el panel o redirigir`);
        assert.ok(authorized.text.includes("Panel de gestión"));
      }
    }

    const canonical = await request(baseUrl, "/admin.html", { cookie: session.cookie });
    assert.equal(canonical.status, 200);
  });
});

test("un token CSRF con caracteres Unicode no provoca un error 500", async () => {
  await withServer(async ({ baseUrl }) => {
    const session = await login(baseUrl);
    const wrongButSameLength = "á".repeat(session.csrfToken.length);
    const result = await request(baseUrl, "/api/admin/campaigns", {
      method: "POST",
      cookie: session.cookie,
      headers: { "X-CSRF-Token": wrongButSameLength },
      body: { title: "Campaña inválida", description: "No debería crearse nunca." },
    });
    assert.equal(result.status, 403);
    assert.match(result.json.error, /Token de seguridad inválido/);
  });
});

test("las acciones administrativas exigen sesión y token CSRF", async () => {
  await withServer(async ({ baseUrl }) => {
    const payload = { title: "Campaña de prueba", description: "Descripción suficientemente larga." };

    const anonymous = await request(baseUrl, "/api/admin/campaigns", { method: "POST", body: payload });
    assert.equal(anonymous.status, 401);

    const session = await login(baseUrl);
    const withoutCsrf = await request(baseUrl, "/api/admin/campaigns", {
      method: "POST",
      body: payload,
      cookie: session.cookie,
    });
    assert.equal(withoutCsrf.status, 403);

    const wrongCsrf = await request(baseUrl, "/api/admin/campaigns", {
      method: "POST",
      body: payload,
      cookie: session.cookie,
      headers: { "X-CSRF-Token": "token-invalido" },
    });
    assert.equal(wrongCsrf.status, 403);

    const crossOrigin = await request(baseUrl, "/api/admin/campaigns", {
      method: "POST",
      body: payload,
      cookie: session.cookie,
      headers: { "X-CSRF-Token": session.csrfToken, Origin: "https://sitio-malicioso.example" },
    });
    assert.equal(crossOrigin.status, 403);
    assert.match(crossOrigin.json.error, /Origen/);
  });
});

test("una cuenta sin rol de administración no puede usar la API privada", async () => {
  await withServer(async ({ baseUrl, store }) => {
    const now = new Date().toISOString();
    store.addUser({
      id: crypto.randomUUID(),
      username: "lector",
      displayName: "Cuenta de solo lectura",
      role: "lector",
      passwordHash: await hashPassword("Lector-Clave-123"),
      createdAt: now,
      updatedAt: now,
      passwordChangedAt: now,
    });

    const session = await login(baseUrl, { username: "lector", password: "Lector-Clave-123" });
    assert.equal(session.status, 200);

    const collaborations = await request(baseUrl, "/api/admin/collaborations", { cookie: session.cookie });
    assert.equal(collaborations.status, 403);

    const csv = await request(baseUrl, "/api/admin/collaborations.csv", { cookie: session.cookie });
    assert.equal(csv.status, 403);

    const create = await request(baseUrl, "/api/admin/campaigns", {
      method: "POST",
      cookie: session.cookie,
      headers: { "X-CSRF-Token": session.csrfToken },
      body: { title: "Campaña no permitida", description: "Esta cuenta no debería poder crearla." },
    });
    assert.equal(create.status, 403);
  });
});

test("CRUD de campañas desde el panel", async () => {
  await withServer(async ({ baseUrl }) => {
    const session = await login(baseUrl);
    const headers = { "X-CSRF-Token": session.csrfToken };

    const invalid = await request(baseUrl, "/api/admin/campaigns", {
      method: "POST",
      body: { title: "ab", description: "corta" },
      cookie: session.cookie,
      headers,
    });
    assert.equal(invalid.status, 400);
    assert.ok(invalid.json.fields.title);
    assert.ok(invalid.json.fields.description);

    const created = await request(baseUrl, "/api/admin/campaigns", {
      method: "POST",
      body: { title: "Jornada de huerta", description: "Sembramos junto a la escuela del barrio." },
      cookie: session.cookie,
      headers,
    });
    assert.equal(created.status, 201);
    const id = created.json.campaign.id;

    const publicList = await request(baseUrl, "/api/campaigns");
    assert.ok(publicList.json.campaigns.some((campaign) => campaign.id === id));

    const updated = await request(baseUrl, `/api/admin/campaigns/${id}`, {
      method: "PUT",
      body: { title: "Jornada de huerta (actualizada)", description: "Nueva descripción de la jornada." },
      cookie: session.cookie,
      headers,
    });
    assert.equal(updated.status, 200);
    assert.equal(updated.json.campaign.title, "Jornada de huerta (actualizada)");

    const missing = await request(baseUrl, "/api/admin/campaigns/00000000-0000-4000-8000-000000000000", {
      method: "PUT",
      body: { title: "Otra campaña", description: "Descripción de otra campaña." },
      cookie: session.cookie,
      headers,
    });
    assert.equal(missing.status, 404);

    const deleted = await request(baseUrl, `/api/admin/campaigns/${id}`, {
      method: "DELETE",
      cookie: session.cookie,
      headers,
    });
    assert.equal(deleted.status, 200);

    const afterDelete = await request(baseUrl, "/api/campaigns");
    assert.ok(!afterDelete.json.campaigns.some((campaign) => campaign.id === id));
  });
});

test("recibe colaboraciones y las registra en el panel", async () => {
  await withServer(async ({ baseUrl, store }) => {
    const payload = {
      name: "Ana García",
      email: "ana@correo.com",
      type: "dinero",
      amount: "10000",
      frequency: "mensual",
    };

    const created = await request(baseUrl, "/api/collaborations", { method: "POST", body: payload });
    assert.equal(created.status, 201);
    assert.match(created.json.reference, /^MV-[A-Z2-9]{6}$/);

    const stored = store.listCollaborations();
    assert.equal(stored.length, 1);
    assert.equal(stored[0].email, "ana@correo.com");
    assert.equal(stored[0].status, "nueva");
    assert.deepEqual(stored[0].details, { amount: 10000, custom: false, frequency: "mensual" });

    const invalid = await request(baseUrl, "/api/collaborations", {
      method: "POST",
      body: { name: "X", email: "no-es-mail", type: "dinero" },
    });
    assert.equal(invalid.status, 400);
    assert.ok(invalid.json.fields.name);
    assert.ok(invalid.json.fields.email);

    const privateList = await request(baseUrl, "/api/admin/collaborations");
    assert.equal(privateList.status, 401);

    const session = await login(baseUrl);
    const adminList = await request(baseUrl, "/api/admin/collaborations", { cookie: session.cookie });
    assert.equal(adminList.status, 200);
    assert.equal(adminList.json.collaborations.length, 1);
    assert.equal(adminList.json.collaborations[0].reference, created.json.reference);

    const csvAnonymous = await request(baseUrl, "/api/admin/collaborations.csv");
    assert.equal(csvAnonymous.status, 401);

    const csv = await request(baseUrl, "/api/admin/collaborations.csv", { cookie: session.cookie });
    assert.equal(csv.status, 200);
    assert.match(csv.headers.get("content-type"), /text\/csv/);
    assert.match(csv.headers.get("content-disposition"), /attachment/);
    assert.ok(csv.text.includes(created.json.reference));

    const id = stored[0].id;
    const patched = await request(baseUrl, `/api/admin/collaborations/${id}`, {
      method: "PATCH",
      body: { status: "revisada" },
      cookie: session.cookie,
      headers: { "X-CSRF-Token": session.csrfToken },
    });
    assert.equal(patched.status, 200);
    assert.equal(patched.json.collaboration.status, "revisada");

    const deleted = await request(baseUrl, `/api/admin/collaborations/${id}`, {
      method: "DELETE",
      cookie: session.cookie,
      headers: { "X-CSRF-Token": session.csrfToken },
    });
    assert.equal(deleted.status, 200);
    assert.equal(store.listCollaborations().length, 0);
  });
});

test("el campo trampa descarta envíos de bots sin guardarlos", async () => {
  await withServer(async ({ baseUrl, store }) => {
    const created = await request(baseUrl, "/api/collaborations", {
      method: "POST",
      body: {
        name: "Bot Automático",
        email: "bot@correo.com",
        type: "difusion",
        channel: "Spam masivo",
        website: "https://spam.example",
      },
    });
    assert.equal(created.status, 201);
    assert.equal(created.json.reference, "MV-000000");
    assert.equal(store.listCollaborations().length, 0);
  });
});

test("limita los envíos repetidos al formulario de colaboración", async () => {
  await withServer(async ({ baseUrl }) => {
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const result = await request(baseUrl, "/api/collaborations", {
        method: "POST",
        body: { name: "X", email: "no-es-mail", type: "otro" },
      });
      assert.equal(result.status, 400);
    }

    const blocked = await request(baseUrl, "/api/collaborations", {
      method: "POST",
      body: {
        name: "Ana García",
        email: "ana@correo.com",
        type: "difusion",
        channel: "Instagram y WhatsApp",
      },
    });
    assert.equal(blocked.status, 429);
    assert.ok(Number(blocked.response.headers.get("retry-after")) >= 1);
  });
});

test("limita los intentos de inicio de sesión fallidos", async () => {
  await withServer(async ({ baseUrl }) => {
    let lastStatus = 0;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const result = await login(baseUrl, { username: ADMIN.username, password: `incorrecta-${attempt}` });
      lastStatus = result.status;
    }
    assert.equal(lastStatus, 401, "los primeros cinco intentos se rechazan por credenciales");

    const blocked = await login(baseUrl, { username: ADMIN.username, password: "incorrecta-final" });
    assert.equal(blocked.status, 429);
    assert.ok(Number(blocked.response.headers.get("retry-after")) >= 1);

    const stillBlocked = await login(baseUrl);
    assert.equal(stillBlocked.status, 429, "incluso la clave correcta queda bloqueada durante la ventana");
  });
});

test("limita los intentos fallidos contra una cuenta aunque cambie la IP", async () => {
  await withServer(
    async ({ baseUrl }) => {
      for (let attempt = 0; attempt < 20; attempt += 1) {
        const result = await request(baseUrl, "/api/auth/login", {
          method: "POST",
          headers: { "X-Forwarded-For": `203.0.113.${attempt + 1}` },
          body: { username: ADMIN.username, password: `mala-${attempt}` },
        });
        assert.equal(result.status, 401);
      }

      const blocked = await request(baseUrl, "/api/auth/login", {
        method: "POST",
        headers: { "X-Forwarded-For": "203.0.113.250" },
        body: { username: ADMIN.username, password: ADMIN.password },
      });
      assert.equal(blocked.status, 429);
      assert.ok(Number(blocked.response.headers.get("retry-after")) >= 1);
    },
    { trustProxy: true },
  );
});

test("rechaza cuerpos de solicitud demasiado grandes", async () => {
  await withServer(async ({ baseUrl }) => {
    const huge = JSON.stringify({ username: "a".repeat(20_000), password: "x" });
    const result = await request(baseUrl, "/api/auth/login", {
      method: "POST",
      body: huge,
      headers: { "Content-Type": "application/json" },
    });
    assert.equal(result.status, 413);
  });
});

test("cierra sesión e invalida el token", async () => {
  await withServer(async ({ baseUrl }) => {
    const session = await login(baseUrl);

    const logout = await request(baseUrl, "/api/auth/logout", {
      method: "POST",
      cookie: session.cookie,
      headers: { "X-CSRF-Token": session.csrfToken },
    });
    assert.equal(logout.status, 200);
    assert.match(logout.setCookie || "", /mv_session=;|Max-Age=0/i);

    const after = await request(baseUrl, "/api/session", { cookie: session.cookie });
    assert.equal(after.json.authenticated, false);
  });
});

test("permite cambiar la contraseña y cierra las sesiones anteriores", async () => {
  await withServer(async ({ baseUrl }) => {
    const session = await login(baseUrl);
    const headers = { "X-CSRF-Token": session.csrfToken };

    const weak = await request(baseUrl, "/api/auth/change-password", {
      method: "POST",
      body: { currentPassword: ADMIN.password, newPassword: "corta" },
      cookie: session.cookie,
      headers,
    });
    assert.equal(weak.status, 400);
    assert.ok(weak.json.fields.newPassword);

    const wrongCurrent = await request(baseUrl, "/api/auth/change-password", {
      method: "POST",
      body: { currentPassword: "no-es-la-clave", newPassword: "NuevaClave123" },
      cookie: session.cookie,
      headers,
    });
    assert.equal(wrongCurrent.status, 400);
    assert.ok(wrongCurrent.json.fields.currentPassword);

    const changed = await request(baseUrl, "/api/auth/change-password", {
      method: "POST",
      body: { currentPassword: ADMIN.password, newPassword: "NuevaClave123" },
      cookie: session.cookie,
      headers,
    });
    assert.equal(changed.status, 200);
    assert.ok(changed.json.csrfToken);
    const newCookie = (changed.setCookie || "").split(";")[0];

    const oldSession = await request(baseUrl, "/api/session", { cookie: session.cookie });
    assert.equal(oldSession.json.authenticated, false);

    const newSession = await request(baseUrl, "/api/session", { cookie: newCookie });
    assert.equal(newSession.json.authenticated, true);

    const oldPassword = await login(baseUrl, { username: ADMIN.username, password: ADMIN.password });
    assert.equal(oldPassword.status, 401);

    const newPassword = await login(baseUrl, { username: ADMIN.username, password: "NuevaClave123" });
    assert.equal(newPassword.status, 200);
  });
});

test("limita los intentos fallidos de cambio de contraseña", async () => {
  await withServer(async ({ baseUrl }) => {
    const session = await login(baseUrl);
    const headers = { "X-CSRF-Token": session.csrfToken };

    for (let attempt = 0; attempt < 10; attempt += 1) {
      const result = await request(baseUrl, "/api/auth/change-password", {
        method: "POST",
        cookie: session.cookie,
        headers,
        body: { currentPassword: `incorrecta-${attempt}`, newPassword: "NuevaClave123" },
      });
      assert.equal(result.status, 400);
    }

    const blocked = await request(baseUrl, "/api/auth/change-password", {
      method: "POST",
      cookie: session.cookie,
      headers,
      body: { currentPassword: ADMIN.password, newPassword: "NuevaClave123" },
    });
    assert.equal(blocked.status, 429);
    assert.ok(Number(blocked.response.headers.get("retry-after")) >= 1);

    // La contraseña original sigue funcionando tras el bloqueo temporal.
    const stillWorks = await login(baseUrl);
    assert.equal(stillWorks.status, 200);
  });
});

test("las rutas de la API inexistentes responden 404 en JSON", async () => {
  await withServer(async ({ baseUrl }) => {
    const result = await request(baseUrl, "/api/inexistente");
    assert.equal(result.status, 404);
    assert.equal(result.json.ok, false);
    assert.equal(result.headers.get("cache-control"), "no-store");
  });
});
