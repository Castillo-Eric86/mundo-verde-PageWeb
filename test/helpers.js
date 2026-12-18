import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { createApp } from "../src/app.js";
import { ensureAdminAccount } from "../src/bootstrap.js";
import { loadConfig } from "../src/config.js";
import { Store } from "../src/store.js";

export const ADMIN = {
  username: "tester",
  password: "Test-Password-123",
  displayName: "Tester de Prueba",
};

/** Levanta una instancia aislada del servidor con una base de datos temporal. */
export async function startTestServer(overrides = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mundo-verde-test-"));
  const dataFile = path.join(dir, "db.json");

  const config = loadConfig(
    { NODE_ENV: "test", SESSION_TTL_MINUTES: "60" },
    {
      dataFile,
      host: "127.0.0.1",
      port: 0,
      cookieSecure: false,
      adminUser: ADMIN.username,
      adminPassword: ADMIN.password,
      adminDisplayName: ADMIN.displayName,
      ...overrides,
    },
  );

  const store = new Store(dataFile).load();
  await ensureAdminAccount(store, config);
  const app = await createApp({ config, store });

  const server = http.createServer(app.handler);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();

  return {
    baseUrl: `http://127.0.0.1:${port}`,
    server,
    app,
    store,
    config,
    dir,
    async close() {
      await new Promise((resolve) => server.close(resolve));
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

/** Petición HTTP de prueba que devuelve cuerpo parseado y cookie de sesión. */
export async function request(baseUrl, pathname, { method = "GET", body, headers = {}, cookie } = {}) {
  const finalHeaders = { ...headers };
  let payload = body;

  if (body !== undefined && typeof body !== "string" && !(body instanceof Uint8Array)) {
    payload = JSON.stringify(body);
    if (!finalHeaders["Content-Type"] && !finalHeaders["content-type"]) {
      finalHeaders["Content-Type"] = "application/json";
    }
  }
  if (cookie) finalHeaders.cookie = cookie;

  const response = await fetch(`${baseUrl}${pathname}`, {
    method,
    body: payload,
    headers: finalHeaders,
    redirect: "manual",
  });

  const text = await response.text();
  let json = null;
  if ((response.headers.get("content-type") || "").includes("application/json")) {
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
  }

  const setCookies = response.headers.getSetCookie ? response.headers.getSetCookie() : [];
  const setCookie = setCookies[0] || response.headers.get("set-cookie") || null;

  return {
    response,
    status: response.status,
    headers: response.headers,
    text,
    json,
    setCookie,
    cookie: setCookie ? setCookie.split(";")[0] : null,
  };
}

/** Inicia sesión con la cuenta de prueba y devuelve cookie + token CSRF. */
export async function login(baseUrl, credentials = ADMIN) {
  const result = await request(baseUrl, "/api/auth/login", {
    method: "POST",
    body: { username: credentials.username, password: credentials.password },
  });
  return {
    ...result,
    cookie: result.cookie,
    csrfToken: result.json ? result.json.csrfToken : null,
  };
}
