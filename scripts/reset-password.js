#!/usr/bin/env node
/**
 * Restablece la contraseña de un usuario de la base local.
 * Uso:
 *   npm run reset-password -- <usuario> [nueva-contraseña]
 * Si no se indica la contraseña, se genera una aleatoria y se muestra en consola.
 * Las sesiones abiertas de esa cuenta quedan invalidadas automáticamente.
 */
import path from "node:path";
import { hashPassword } from "../src/auth.js";
import { generatePassword } from "../src/bootstrap.js";
import { loadConfig, ROOT_DIR } from "../src/config.js";
import { loadEnvFile } from "../src/env.js";
import { Store } from "../src/store.js";
import { passwordPolicyError } from "../src/validate.js";

loadEnvFile(path.join(ROOT_DIR, ".env"));

// Usa la misma configuración y el mismo archivo de datos que el servidor.
const config = loadConfig();
const store = new Store(config.dataFile).load();

// Argumentos: usuario (opcional, por defecto ADMIN_USER) y contraseña (opcional).
const [usernameArg, passwordArg] = process.argv.slice(2);
// El nombre se normaliza igual que al crear la cuenta (minúsculas y sin espacios).
const username = (usernameArg || config.adminUser || "admin").trim().toLowerCase();
const user = store.findUserByUsername(username);

if (!user) {
  const available = store.listUsers().map((item) => item.username).join(", ") || "(ninguno)";
  console.error(`No se encontró el usuario "${username}". Usuarios disponibles: ${available}`);
  process.exit(1);
}

const generated = !passwordArg;
const password = passwordArg || generatePassword();
const policyError = passwordPolicyError(password);
if (policyError) {
  console.error(policyError);
  process.exit(1);
}

// Se guarda el hash nuevo y la marca de tiempo: el servidor, si está encendido,
// detecta el cambio del archivo e invalida las sesiones anteriores.
const passwordHash = await hashPassword(password);
const now = new Date().toISOString();
store.updateUser(user.id, { passwordHash, passwordChangedAt: now, updatedAt: now });

if (generated) {
  console.log("Contraseña restablecida correctamente.");
  console.log(`  Usuario:    ${user.username}`);
  console.log(`  Contraseña: ${password}`);
  console.log("Anotá la contraseña ahora: se muestra una única vez y solo se guarda cifrada.");
} else {
  console.log(`Contraseña actualizada para el usuario "${user.username}".`);
}
console.log("Las sesiones abiertas de esa cuenta quedaron invalidadas.");
