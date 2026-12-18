import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { Store } from "../src/store.js";

function temporaryFile() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mundo-verde-store-"));
  return {
    file: path.join(dir, "db.json"),
    cleanup: () => fs.rmSync(dir, { recursive: true, force: true }),
  };
}

test("Store crea la base con las campañas iniciales y permisos restringidos", () => {
  const { file, cleanup } = temporaryFile();
  try {
    const store = new Store(file).load();
    assert.equal(store.listCampaigns().length, 4);
    assert.equal(store.listUsers().length, 0);
    assert.equal(store.listCollaborations().length, 0);

    if (process.platform !== "win32") {
      const mode = fs.statSync(file).mode & 0o777;
      assert.equal(mode, 0o600);
    }
  } finally {
    cleanup();
  }
});

test("Store detecta cambios de otro proceso sin perderlos", () => {
  const { file, cleanup } = temporaryFile();
  try {
    const serverStore = new Store(file).load();
    const externalStore = new Store(file).load();

    externalStore.addUser({
      id: "user-1",
      username: "admin",
      displayName: "Admin",
      passwordHash: "hash-externo",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    // El servidor en memoria todavía no lo sabía, pero debe recargar el archivo.
    assert.equal(serverStore.findUserByUsername("admin")?.passwordHash, "hash-externo");

    serverStore.createCampaign({ title: "Nueva campaña", description: "Descripción de prueba." });

    const reloaded = new Store(file).load();
    assert.ok(reloaded.findUserByUsername("admin"), "no debe perderse el cambio externo");
    assert.equal(reloaded.listCampaigns().length, 5);
  } finally {
    cleanup();
  }
});

test("Store conserva la versión anterior si falla el reemplazo de la base", (context) => {
  const { file, cleanup } = temporaryFile();
  context.after(cleanup);
  const store = new Store(file).load();
  const original = store.listCampaigns();
  const rename = context.mock.method(fs, "renameSync", () => {
    throw new Error("No se pudo reemplazar el archivo");
  });

  assert.throws(() => store.createCampaign({ title: "Prueba", description: "Una campaña de prueba." }),
    /No se pudo reemplazar el archivo/);
  assert.deepEqual(store.listCampaigns(), original);
  assert.deepEqual(new Store(file).load().listCampaigns(), original);
  assert.deepEqual(fs.readdirSync(path.dirname(file)), ["db.json"]);

  rename.mock.restore();
  store.createCampaign({ title: "Prueba", description: "Una campaña de prueba." });
  assert.equal(new Store(file).load().listCampaigns().length, original.length + 1);
});

test("Store respeta el bloqueo de otro proceso sin dejar cambios pendientes", (context) => {
  const { file, cleanup } = temporaryFile();
  context.after(cleanup);
  const store = new Store(file).load();
  const original = store.listCampaigns();
  fs.writeFileSync(`${file}.lock`, "", { flag: "wx" });

  assert.throws(() => store.deleteCampaign(original[0].id), { code: "EEXIST" });
  assert.deepEqual(store.listCampaigns(), original);
  assert.ok(fs.existsSync(`${file}.lock`));
});

test("Store ignora entradas de usuario con forma inválida al buscar por nombre", () => {
  const { file, cleanup } = temporaryFile();
  try {
    fs.writeFileSync(
      file,
      JSON.stringify({
        version: 1,
        users: [{ id: "roto" }, { id: "ok", username: "Admin" }],
        campaigns: [],
        collaborations: [],
      }),
    );
    const store = new Store(file).load();
    assert.equal(store.findUserByUsername("admin")?.id, "ok");
    assert.equal(store.findUserByUsername("otro"), null);
  } finally {
    cleanup();
  }
});
