import assert from "node:assert/strict";
import { test } from "node:test";
import {
  getClientIp,
  isSameOriginRequest,
  parseCookies,
  serializeCookie,
} from "../src/security.js";

test("getClientIp usa la IP del extremo derecho de X-Forwarded-For con proxy confiable", () => {
  const req = {
    headers: { "x-forwarded-for": "1.2.3.4, 203.0.113.7" },
    socket: { remoteAddress: "10.0.0.2" },
  };
  assert.equal(getClientIp(req, { trustProxy: true }), "203.0.113.7");
  assert.equal(getClientIp(req, { trustProxy: false }), "10.0.0.2");
});

test("getClientIp ignora valores inválidos de X-Forwarded-For y cae a la conexión", () => {
  assert.equal(
    getClientIp(
      { headers: { "x-forwarded-for": "no-es-ip" }, socket: { remoteAddress: "10.0.0.2" } },
      { trustProxy: true },
    ),
    "10.0.0.2",
  );
  assert.equal(
    getClientIp(
      { headers: { "x-forwarded-for": "198.51.100.9:443" }, socket: { remoteAddress: "10.0.0.3" } },
      { trustProxy: true },
    ),
    "198.51.100.9",
  );
  assert.equal(
    getClientIp(
      { headers: { "x-forwarded-for": "basura, 2001:db8::1" }, socket: { remoteAddress: "10.0.0.2" } },
      { trustProxy: true },
    ),
    "2001:db8::1",
  );
});

test("parseCookies decodifica valores y no hereda propiedades del prototipo", () => {
  const cookies = parseCookies({ headers: { cookie: "mv_session=abc%2Bdef; otra=1; mv_session=ignorada" } });
  assert.equal(cookies.mv_session, "abc+def");
  assert.equal(cookies.otra, "1");
  assert.equal(Object.getPrototypeOf(cookies), null);
});

test("serializeCookie arma una cookie segura y la expira correctamente", () => {
  const cookie = serializeCookie("mv_session", "token", {
    maxAge: 60,
    secure: true,
    httpOnly: true,
    sameSite: "Strict",
  });
  assert.match(cookie, /^mv_session=token; Path=\/; Max-Age=60; HttpOnly; Secure; SameSite=Strict$/);

  const cleared = serializeCookie("mv_session", "", { maxAge: 0 });
  assert.match(cleared, /Max-Age=0/);
  assert.match(cleared, /Expires=Thu, 01 Jan 1970 00:00:00 GMT/);
});

test("isSameOriginRequest acepta el mismo origen y rechaza orígenes externos", () => {
  assert.equal(
    isSameOriginRequest({ headers: { host: "localhost:3000", origin: "http://localhost:3000" } }),
    true,
  );
  assert.equal(
    isSameOriginRequest({ headers: { host: "localhost:3000", origin: "https://sitio-malicioso.example" } }),
    false,
  );
  assert.equal(
    isSameOriginRequest({ headers: { host: "localhost:3000", origin: "null" } }),
    false,
  );
  assert.equal(
    isSameOriginRequest({ headers: { host: "localhost:3000" } }),
    true,
  );
  assert.equal(
    isSameOriginRequest({
      headers: { host: "localhost:3000", referer: "http://localhost:3000/quierocolaborar.html" },
    }),
    true,
    "sin Origin, un Referer del mismo origen es válido",
  );
  assert.equal(
    isSameOriginRequest({
      headers: { host: "localhost:3000", referer: "https://sitio-malicioso.example/form" },
    }),
    false,
    "un Referer de otro origen debe rechazarse",
  );
  assert.equal(
    isSameOriginRequest({
      headers: { host: "localhost:3000", origin: "http://localhost:3000", "sec-fetch-site": "same-site" },
    }),
    false,
    "Sec-Fetch-Site distinto de same-origin/none se rechaza aunque el Origin coincida",
  );
  assert.equal(
    isSameOriginRequest({
      headers: { host: "localhost:3000", origin: "http://localhost:3000", "sec-fetch-site": "same-origin" },
    }),
    true,
  );
  assert.equal(
    isSameOriginRequest({
      headers: { host: "localhost:3000", origin: "http://localhost:3000", "sec-fetch-site": "none" },
    }),
    true,
  );
});
