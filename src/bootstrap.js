import crypto from "node:crypto";
import { hashPassword } from "./auth.js";
import { passwordPolicyError } from "./validate.js";

// Usuario válido: minúsculas, números, punto, guion o guion bajo (3 a 32 caracteres).
const USERNAME_PATTERN = /^[a-z0-9._-]{3,32}$/;
// Alfabeto sin caracteres ambiguos (I, l, O, 0, 1) para contraseñas generadas.
const LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const DIGITS = "23456789";
const ALPHABET = LETTERS + DIGITS;
const PASSWORD_LENGTH = 16;

/**
 * Genera una contraseña aleatoria de 16 caracteres que siempre cumple la
 * política (al menos una letra y un dígito) y evita caracteres ambiguos.
 */
export function generatePassword() {
  const characters = [
    DIGITS[crypto.randomInt(DIGITS.length)],
    LETTERS[crypto.randomInt(LETTERS.length)],
  ];
  while (characters.length < PASSWORD_LENGTH) {
    characters.push(ALPHABET[crypto.randomInt(ALPHABET.length)]);
  }
  // Mezcla Fisher-Yates para que los caracteres obligatorios no queden siempre al inicio.
  for (let index = characters.length - 1; index > 0; index -= 1) {
    const swapIndex = crypto.randomInt(index + 1);
    [characters[index], characters[swapIndex]] = [characters[swapIndex], characters[index]];
  }
  return characters.join("");
}

/**
 * Crea la cuenta de administración la primera vez que se inicia el servidor
 * (o si la base de datos todavía no tiene usuarios).
 * Si no se definió ADMIN_PASSWORD, genera una contraseña aleatoria y la devuelve
 * para mostrarla una única vez en la consola.
 */
export async function ensureAdminAccount(store, config) {
  if (store.listUsers().length > 0) {
    return { created: false };
  }

  const username = String(config.adminUser || "admin").trim().toLowerCase();
  if (!USERNAME_PATTERN.test(username)) {
    throw new Error("ADMIN_USER inválido: usá entre 3 y 32 caracteres (letras minúsculas, números, punto, guion o guion bajo).");
  }

  const generated = !config.adminPassword;
  const password = config.adminPassword || generatePassword();

  if (!generated) {
    const policyError = passwordPolicyError(password);
    if (policyError) {
      throw new Error(`ADMIN_PASSWORD inválida: ${policyError} Cambiala en el archivo .env.`);
    }
  } else {
    const policyError = passwordPolicyError(password);
    if (policyError) {
      throw new Error(`No se pudo generar una contraseña segura: ${policyError}`);
    }
  }

  const passwordHash = await hashPassword(password);
  const now = new Date().toISOString();

  // Se guarda solo el hash: la contraseña en claro nunca se escribe en la base.
  store.addUser({
    id: crypto.randomUUID(),
    username,
    displayName: config.adminDisplayName || "Administración",
    role: "admin",
    passwordHash,
    createdAt: now,
    updatedAt: now,
    passwordChangedAt: now,
  });

  // `password` solo viaja al llamador cuando fue generada, para mostrarla una vez.
  return {
    created: true,
    username,
    password: generated ? password : null,
    generated,
  };
}
