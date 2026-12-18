import assert from "node:assert/strict";
import { test } from "node:test";
import { hashPassword, RateLimiter, SessionManager, verifyPassword } from "../src/auth.js";

test("hashPassword genera un hash scrypt con sal única", async () => {
  const first = await hashPassword("mi clave secreta");
  const second = await hashPassword("mi clave secreta");
  assert.match(first, /^scrypt\$32768\$8\$1\$[A-Za-z0-9+/=]+\$[A-Za-z0-9+/=]+$/);
  assert.notEqual(first, second, "dos hashes de la misma clave no deben coincidir (sal aleatoria)");
  assert.ok(!first.includes("mi clave secreta"));
});

test("verifyPassword acepta la clave correcta y rechaza el resto", async () => {
  const hash = await hashPassword("Segura-1234");
  assert.equal(await verifyPassword("Segura-1234", hash), true);
  assert.equal(await verifyPassword("segura-1234", hash), false);
  assert.equal(await verifyPassword("", hash), false);
  assert.equal(await verifyPassword("Segura-1234", ""), false);
  assert.equal(await verifyPassword("Segura-1234", "texto-plano"), false);
  assert.equal(await verifyPassword("Segura-1234", "scrypt$1$8$1$abc$def"), false);
  assert.equal(await verifyPassword("Segura-1234", null), false);

  // Los parámetros deben ser enteros exactos: no se aceptan sufijos ni valores raros.
  const valid = await hashPassword("Segura-1234");
  const parts = valid.split("$");
  const withSuffix = [parts[0], `${parts[1]}abc`, parts[2], parts[3], parts[4], parts[5]].join("$");
  assert.equal(await verifyPassword("Segura-1234", withSuffix), false);
  const withDecimal = [parts[0], "32768.5", parts[2], parts[3], parts[4], parts[5]].join("$");
  assert.equal(await verifyPassword("Segura-1234", withDecimal), false);
  const invalidBase64 = [parts[0], parts[1], parts[2], parts[3], "!!!", "???"].join("$");
  assert.equal(await verifyPassword("Segura-1234", invalidBase64), false);
});

test("SessionManager crea, recupera y expira sesiones", () => {
  const manager = new SessionManager({ ttlMs: 60_000 });
  const { token, session } = manager.create("user-1");

  assert.ok(token.length >= 40);
  assert.equal(session.userId, "user-1");
  assert.ok(session.csrfToken.length >= 20);

  const loaded = manager.get(token);
  assert.equal(loaded.userId, "user-1");

  // El token en claro no se guarda en memoria.
  const keys = [...manager.sessions.keys()];
  assert.equal(keys.includes(token), false);

  manager.destroy(token);
  assert.equal(manager.get(token), null);

  const other = manager.create("user-2");
  manager.destroyByUserId("user-2");
  assert.equal(manager.get(other.token), null);
});

test("SessionManager descarta sesiones vencidas", async () => {
  const manager = new SessionManager({ ttlMs: 5 });
  const { token } = manager.create("user-1");
  await new Promise((resolve) => setTimeout(resolve, 15));
  assert.equal(manager.get(token), null);
  assert.equal(manager.sessions.size, 0);
});

test("RateLimiter cuenta intentos dentro de la ventana", () => {
  const limiter = new RateLimiter();
  assert.equal(limiter.hit("ip", 2, 60_000).limited, false);
  assert.equal(limiter.peek("ip", 2, 60_000).limited, false);
  assert.equal(limiter.hit("ip", 2, 60_000).limited, false);
  const third = limiter.peek("ip", 2, 60_000);
  assert.equal(third.limited, true);
  assert.ok(third.retryAfter >= 1);

  limiter.reset("ip");
  assert.equal(limiter.peek("ip", 2, 60_000).limited, false);
});

test("RateLimiter reserva cupo por clave y por proceso hasta que termina el trabajo", () => {
  const limiter = new RateLimiter();
  const account = { key: "cuenta", limit: 2, windowMs: 60_000 };
  const other = { ...account, key: "otra-cuenta" };
  limiter.hit(account.key, account.limit, account.windowMs);

  const first = limiter.reserve([account], 2);
  assert.equal(typeof first.release, "function");
  assert.equal(limiter.reserve([account], 2).retryAfter, 1);

  const second = limiter.reserve([other], 2);
  assert.equal(typeof second.release, "function");
  assert.equal(limiter.reserve([{ ...other, key: "tercera-cuenta" }], 2).retryAfter, 1);

  first.release();
  const available = limiter.reserve([account], 2);
  assert.equal(typeof available.release, "function");
  available.release();
  second.release();
});
