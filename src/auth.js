import crypto from "node:crypto";
import { promisify } from "node:util";

const scryptAsync = promisify(crypto.scrypt);

// Parámetros de scrypt recomendados para contraseñas: costo de CPU/memoria alto
// (N=32768 usa ~32 MB) pero razonable para un servidor escolar pequeño.
const SCRYPT = {
  N: 32768,
  r: 8,
  p: 1,
  keylen: 64,
  maxmem: 96 * 1024 * 1024,
};

/** Serializa los parámetros y el hash en el formato scrypt$N$r$p$sal$hash. */
function encodeHash({ N, r, p, salt, hash }) {
  return ["scrypt", N, r, p, salt.toString("base64"), hash.toString("base64")].join("$");
}

/**
 * Genera un hash scrypt con sal aleatoria por contraseña.
 * Formato: scrypt$N$r$p$sal$hash
 */
export async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = await scryptAsync(password, salt, SCRYPT.keylen, {
    N: SCRYPT.N,
    r: SCRYPT.r,
    p: SCRYPT.p,
    maxmem: SCRYPT.maxmem,
  });
  return encodeHash({ N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p, salt, hash });
}

/**
 * Compara una contraseña con un hash almacenado en tiempo constante.
 * Devuelve false ante hashes mal formados o parámetros fuera de rango.
 */
export async function verifyPassword(password, stored) {
  if (typeof password !== "string" || typeof stored !== "string") return false;

  const parts = stored.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;

  // Los parámetros deben ser enteros decimales exactos y estar dentro de rangos seguros.
  if (!parts.slice(1, 4).every((part) => /^\d+$/.test(part))) return false;
  const N = Number(parts[1]);
  const r = Number(parts[2]);
  const p = Number(parts[3]);
  if (
    !Number.isInteger(N) || N < 16384 || N > 131072 || (N & (N - 1)) !== 0 ||
    !Number.isInteger(r) || r < 8 || r > 16 ||
    !Number.isInteger(p) || p < 1 || p > 4
  ) {
    return false;
  }

  let salt;
  let expected;
  try {
    salt = Buffer.from(parts[4], "base64");
    expected = Buffer.from(parts[5], "base64");
  } catch {
    return false;
  }
  if (salt.length < 8 || expected.length < 16) return false;

  try {
    const derived = await scryptAsync(password, salt, expected.length, {
      N,
      r,
      p,
      maxmem: Math.max(SCRYPT.maxmem, 256 * N * r),
    });
    return derived.length === expected.length && crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

/** Hash descartable para igualar tiempos cuando el usuario no existe. */
export function createDummyHash() {
  return hashPassword(crypto.randomBytes(24).toString("base64url"));
}

/**
 * Sesiones en memoria: la cookie lleva un token aleatorio y en memoria
 * solamente se guarda su hash SHA-256. Las sesiones expiran por tiempo.
 */
export class SessionManager {
  /** Inicializa el mapa de sesiones y la duración configurada (ttlMs). */
  constructor({ ttlMs }) {
    this.ttlMs = ttlMs;
    this.sessions = new Map();
  }

  /** Guarda en memoria solo el hash SHA-256 del token, nunca el token en claro. */
  static hashToken(token) {
    return crypto.createHash("sha256").update(token).digest("hex");
  }

  /** Crea una sesión nueva con token aleatorio, CSRF propio y vencimiento. */
  create(userId) {
    const token = crypto.randomBytes(32).toString("base64url");
    const now = Date.now();
    const session = {
      tokenHash: SessionManager.hashToken(token),
      userId,
      csrfToken: crypto.randomBytes(24).toString("base64url"),
      createdAt: now,
      expiresAt: now + this.ttlMs,
    };
    this.sessions.set(session.tokenHash, session);
    return { token, session };
  }

  /** Busca una sesión por token y la elimina si ya venció. */
  get(token) {
    if (typeof token !== "string" || token.length < 20) return null;
    const key = SessionManager.hashToken(token);
    const session = this.sessions.get(key);
    if (!session) return null;
    if (Date.now() >= session.expiresAt) {
      this.sessions.delete(key);
      return null;
    }
    return session;
  }

  /** Cierra una sesión puntual (cerrar sesión). */
  destroy(token) {
    if (typeof token !== "string") return;
    this.sessions.delete(SessionManager.hashToken(token));
  }

  /** Cierra todas las sesiones de una cuenta (cambio o restablecimiento de contraseña). */
  destroyByUserId(userId) {
    for (const [key, session] of this.sessions) {
      if (session.userId === userId) this.sessions.delete(key);
    }
  }

  /** Limpieza periódica de sesiones vencidas para no acumular memoria. */
  cleanup() {
    const now = Date.now();
    for (const [key, session] of this.sessions) {
      if (now >= session.expiresAt) this.sessions.delete(key);
    }
  }
}

/** Limitador de intentos con ventana deslizante, en memoria. */
export class RateLimiter {
  /** Crea el mapa de contadores; cada clave guarda sus marcas de tiempo. */
  constructor() {
    this.hits = new Map();
    this.pending = new Map();
    this.pendingTotal = 0;
  }

  /**
   * Reserva cupo antes de iniciar trabajo asíncrono. Las reservas activas comparten
   * los límites con los fallos previos y tienen un tope general por proceso.
   */
  reserve(rules, maxConcurrent) {
    let retryAfter = this.pendingTotal >= maxConcurrent ? 1 : 0;
    for (const { key, limit, windowMs } of rules) {
      const state = this.peek(key, limit, windowMs);
      if (state.limited) {
        retryAfter = Math.max(retryAfter, state.retryAfter);
      } else if ((this.pending.get(key) || 0) >= state.remaining) {
        retryAfter = Math.max(retryAfter, 1);
      }
    }
    if (retryAfter > 0) return { retryAfter };

    this.pendingTotal += 1;
    for (const { key } of rules) this.pending.set(key, (this.pending.get(key) || 0) + 1);
    return {
      release: () => {
        this.pendingTotal -= 1;
        for (const { key } of rules) {
          const remaining = this.pending.get(key) - 1;
          if (remaining === 0) this.pending.delete(key);
          else this.pending.set(key, remaining);
        }
      },
    };
  }

  /**
   * Devuelve la lista de intentos vigentes de una clave y descarta los vencidos.
   * Cada clave guarda marcas de tiempo en orden creciente.
   */
  #active(key, windowMs, now) {
    const list = this.hits.get(key);
    if (!list) return [];
    const threshold = now - windowMs;
    while (list.length && list[0] <= threshold) list.shift();
    if (list.length === 0) this.hits.delete(key);
    return list;
  }

  /**
   * Consulta si la clave alcanzó el límite sin registrar un intento nuevo.
   * `retryAfter` indica cuántos segundos faltan para que vuelva a haber cupo.
   */
  peek(key, limit, windowMs) {
    const now = Date.now();
    const list = this.#active(key, windowMs, now);
    if (list.length < limit) {
      return { limited: false, retryAfter: 0, remaining: limit - list.length };
    }
    return {
      limited: true,
      retryAfter: Math.max(1, Math.ceil((list[list.length - limit] + windowMs - now) / 1000)),
      remaining: 0,
    };
  }

  /** Registra un intento nuevo y devuelve si con este ya se superó el límite. */
  hit(key, limit, windowMs) {
    const now = Date.now();
    const list = this.#active(key, windowMs, now);
    list.push(now);
    this.hits.set(key, list);
    if (list.length <= limit) {
      return { limited: false, retryAfter: 0, remaining: limit - list.length };
    }
    return {
      limited: true,
      retryAfter: Math.max(1, Math.ceil((list[list.length - limit] + windowMs - now) / 1000)),
      remaining: 0,
    };
  }

  /** Borra el contador de una clave (por ejemplo, tras un login exitoso). */
  reset(key) {
    this.hits.delete(key);
  }

  /** Elimina claves sin actividad reciente para liberar memoria. */
  cleanup() {
    const now = Date.now();
    for (const [key, list] of this.hits) {
      // Las ventanas máximas usadas son de 15 minutos; se conserva margen.
      const last = list[list.length - 1];
      if (!last || last < now - 60 * 60 * 1000) this.hits.delete(key);
    }
  }
}
