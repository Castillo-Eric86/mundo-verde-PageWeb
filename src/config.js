import path from "node:path";
import { fileURLToPath } from "node:url";

// Carpeta raíz del proyecto (donde viven server.js, public/, data/, etc.).
const CURRENT_DIR = path.dirname(fileURLToPath(import.meta.url));
export const ROOT_DIR = path.resolve(CURRENT_DIR, "..");

/**
 * Convierte una variable de entorno en entero dentro de [min, max].
 * Si está vacía, no es un número entero positivo o queda fuera de rango, usa el valor por defecto.
 */
function parseInteger(value, fallback, { min, max }) {
  if (value === undefined || value === null || value === "") return fallback;
  const text = String(value).trim();
  if (!/^\d+$/.test(text)) return fallback;
  const parsed = Number(text);
  if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) return fallback;
  return parsed;
}

/** Interpreta una variable booleana ("1", "true", "yes", "on", "sí") con valor por defecto. */
function parseBoolean(value, fallback = false) {
  if (value === undefined || value === null || value === "") return fallback;
  return ["1", "true", "yes", "on", "si", "sí"].includes(String(value).trim().toLowerCase());
}

/**
 * Construye la configuración de la aplicación a partir de variables de entorno.
 * `overrides` permite a las pruebas usar un archivo de datos y un puerto propios.
 */
export function loadConfig(env = process.env, overrides = {}) {
  // En producción se asumen cookies Secure y HSTS salvo que se indique lo contrario.
  const production = (env.NODE_ENV || "development") === "production";

  const config = {
    rootDir: ROOT_DIR,
    publicDir: path.join(ROOT_DIR, "public"),
    dataFile: env.DATA_FILE ? path.resolve(env.DATA_FILE) : path.join(ROOT_DIR, "data", "db.json"),
    host: env.HOST || "127.0.0.1",
    port: parseInteger(env.PORT, 3000, { min: 0, max: 65535 }),
    production,
    cookieSecure: parseBoolean(env.COOKIE_SECURE, production),
    trustProxy: parseBoolean(env.TRUST_PROXY, false),
    sessionTtlMs: parseInteger(env.SESSION_TTL_MINUTES, 240, { min: 5, max: 1440 }) * 60 * 1000,
    adminUser: env.ADMIN_USER || "admin",
    adminPassword: env.ADMIN_PASSWORD || "",
    adminDisplayName: env.ADMIN_DISPLAY_NAME || "Administración",
  };

  return { ...config, ...overrides };
}
