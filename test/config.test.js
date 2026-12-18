import assert from "node:assert/strict";
import { test } from "node:test";
import { loadConfig } from "../src/config.js";

test("loadConfig usa valores por defecto seguros con un entorno vacío", () => {
  const config = loadConfig({});
  assert.equal(config.port, 3000);
  assert.equal(config.host, "127.0.0.1");
  assert.equal(config.production, false);
  assert.equal(config.cookieSecure, false);
  assert.equal(config.trustProxy, false);
  assert.equal(config.sessionTtlMs, 240 * 60 * 1000);
  assert.equal(config.adminUser, "admin");
  assert.equal(config.adminPassword, "");
  assert.ok(config.dataFile.endsWith("db.json"));
});

test("loadConfig interpreta números y booleanos y descarta valores inválidos", () => {
  const config = loadConfig({
    NODE_ENV: "production",
    PORT: "8080",
    SESSION_TTL_MINUTES: "60",
    TRUST_PROXY: "sí",
    ADMIN_USER: "equipo",
    ADMIN_PASSWORD: "ClaveSegura123",
  });
  assert.equal(config.port, 8080);
  assert.equal(config.production, true);
  assert.equal(config.cookieSecure, true, "en producción la cookie es Secure por defecto");
  assert.equal(config.trustProxy, true);
  assert.equal(config.sessionTtlMs, 60 * 60 * 1000);
  assert.equal(config.adminUser, "equipo");

  const invalid = loadConfig({
    PORT: "3000abc",
    SESSION_TTL_MINUTES: "2",
    COOKIE_SECURE: "no",
  });
  assert.equal(invalid.port, 3000, "un puerto con texto agregado usa el valor por defecto");
  assert.equal(invalid.sessionTtlMs, 240 * 60 * 1000, "una duración fuera de rango usa el valor por defecto");
  assert.equal(invalid.cookieSecure, false);

  assert.equal(loadConfig({ PORT: "70000" }).port, 3000);
  assert.equal(loadConfig({ PORT: "0" }).port, 0, "el puerto 0 es válido para pruebas");
  assert.equal(loadConfig({ SESSION_TTL_MINUTES: "1441" }).sessionTtlMs, 240 * 60 * 1000);
});

test("loadConfig permite sobrescribir valores desde las pruebas", () => {
  const config = loadConfig({ PORT: "3000" }, { port: 0, publicDir: "/tmp/public", dataFile: "/tmp/db.json" });
  assert.equal(config.port, 0);
  assert.equal(config.publicDir, "/tmp/public");
  assert.equal(config.dataFile, "/tmp/db.json");
});
