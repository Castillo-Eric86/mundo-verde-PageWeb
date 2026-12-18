import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { verifyPassword } from "../src/auth.js";
import { ensureAdminAccount, generatePassword } from "../src/bootstrap.js";
import { Store } from "../src/store.js";
import { passwordPolicyError } from "../src/validate.js";

function temporaryStore() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mundo-verde-bootstrap-"));
  return {
    dir,
    store: new Store(path.join(dir, "db.json")).load(),
    cleanup: () => fs.rmSync(dir, { recursive: true, force: true }),
  };
}

test("generatePassword siempre cumple la política de contraseñas", () => {
  for (let index = 0; index < 200; index += 1) {
    const password = generatePassword();
    assert.equal(password.length, 16);
    assert.equal(passwordPolicyError(password), null, `contraseña inválida generada: ${password}`);
  }
});

test("ensureAdminAccount genera una contraseña aleatoria cuando no se configura una", async () => {
  const { store, cleanup } = temporaryStore();
  try {
    const result = await ensureAdminAccount(store, {
      adminUser: "Admin",
      adminPassword: "",
      adminDisplayName: "Administración",
    });

    assert.equal(result.created, true);
    assert.equal(result.username, "admin");
    assert.equal(result.generated, true);
    assert.equal(passwordPolicyError(result.password), null);

    const user = store.findUserByUsername("admin");
    assert.ok(user);
    assert.ok(!user.passwordHash.includes(result.password));
    assert.equal(await verifyPassword(result.password, user.passwordHash), true);
  } finally {
    cleanup();
  }
});

test("ensureAdminAccount rechaza una ADMIN_PASSWORD que no cumple la política", async () => {
  const { store, cleanup } = temporaryStore();
  try {
    await assert.rejects(
      ensureAdminAccount(store, { adminUser: "admin", adminPassword: "sololetras" }),
      /ADMIN_PASSWORD inválida/,
    );
    await assert.rejects(
      ensureAdminAccount(store, { adminUser: "admin", adminPassword: "corta" }),
      /al menos 10 caracteres/,
    );
    assert.equal(store.listUsers().length, 0);
  } finally {
    cleanup();
  }
});
