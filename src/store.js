import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

// Alfabeto sin caracteres ambiguos (0/O, 1/I) para los códigos de referencia.
const REFERENCE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

// Campañas iniciales que se crean al iniciar una base vacía por primera vez.
export const SEED_CAMPAIGNS = [
  {
    title: "Concientización en escuelas",
    description:
      "Programa de educación ambiental en escuelas primarias, con talleres interactivos y huertas escolares. Participan más de 15 instituciones en tres ciudades.",
  },
  {
    title: "Limpieza y desintoxicación de ríos",
    description:
      "Jornadas de limpieza y recuperación de espacios ribereños contaminados. Trabajamos junto a voluntarios y municipios locales.",
  },
  {
    title: "Reforestación",
    description:
      "Campaña de plantación de árboles nativos en zonas urbanas y rurales, con la meta de plantar 10.000 ejemplares para 2026.",
  },
  {
    title: "Concientización en el hogar",
    description:
      "Asesoramos a familias para incorporar hábitos sostenibles en casa: separación de residuos, compostaje y ahorro energético.",
  },
];

// Estructura mínima de una base nueva.
const EMPTY_DB = () => ({
  version: 1,
  users: [],
  campaigns: [],
  collaborations: [],
});

/** Asegura que la base leída tenga las colecciones esperadas como arreglos. */
function normalizeDatabase(parsed) {
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("La base de datos debe ser un objeto JSON.");
  }

  return {
    version: 1,
    users: Array.isArray(parsed.users) ? parsed.users : [],
    campaigns: Array.isArray(parsed.campaigns) ? parsed.campaigns : [],
    collaborations: Array.isArray(parsed.collaborations) ? parsed.collaborations : [],
  };
}

/** Crea las cuatro campañas de ejemplo con identificadores y fechas únicos. */
function seedCampaigns() {
  const now = new Date().toISOString();
  return SEED_CAMPAIGNS.map((campaign, index) => ({
    id: crypto.randomUUID(),
    title: campaign.title,
    description: campaign.description,
    createdAt: new Date(Date.parse(now) + index).toISOString(),
    updatedAt: now,
  }));
}

/**
 * Genera un código de referencia único con formato MV-XXXXXX.
 * Reintenta hasta 20 veces y, si no lo logra, usa un fragmento de UUID.
 */
function generateReference(existing) {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const bytes = crypto.randomBytes(6);
    let code = "";
    for (const byte of bytes) {
      code += REFERENCE_ALPHABET[byte % REFERENCE_ALPHABET.length];
    }
    const reference = `MV-${code}`;
    if (!existing.some((item) => item.reference === reference)) return reference;
  }
  return `MV-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
}

/**
 * Almacén de datos en un archivo JSON local con escritura atómica.
 * Para el volumen de este proyecto es suficiente y no requiere dependencias.
 */
export class Store {
  /** Prepara el almacén para un archivo; los datos se cargan con load(). */
  constructor(filePath) {
    this.filePath = filePath;
    this.data = null;
    this.fileSignature = null;
  }

  /**
   * Firma liviana del archivo (dispositivo, inodo, tamaño y fechas) para detectar
   * si otro proceso lo reemplazó sin tener que leer todo el JSON en cada acceso.
   */
  #statSignature() {
    try {
      const stat = fs.statSync(this.filePath);
      return `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}`;
    } catch (error) {
      if (error.code === "ENOENT") return null;
      throw error;
    }
  }

  /** Lee y valida el JSON del disco; devuelve la firma y los datos normalizados. */
  #readFromDisk() {
    // La firma se toma antes de leer: si el archivo cambia justo después,
    // la próxima sincronización volverá a leerlo (recargar es inocuo).
    const signature = this.#statSignature();
    if (signature === null) return { signature: null, data: null };

    let raw;
    try {
      raw = fs.readFileSync(this.filePath, "utf8");
    } catch (error) {
      if (error.code === "ENOENT") return { signature: null, data: null };
      throw error;
    }

    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new Error(`El archivo de datos está dañado y no se pudo leer: ${this.filePath}`);
    }
    return { signature, data: normalizeDatabase(parsed) };
  }

  /**
   * Recarga la base si otro proceso (por ejemplo scripts/reset-password.js)
   * la modificó desde el último acceso. Así los cambios externos no se pierden
   * ni quedan ocultos por la copia en memoria del servidor.
   */
  #syncFromDisk() {
    if (!this.data) return;
    const signature = this.#statSignature();
    if (signature === this.fileSignature) return;

    const loaded = this.#readFromDisk();
    if (!loaded.data) throw new Error("El archivo de datos desapareció mientras el servidor estaba en ejecución.");
    this.data = loaded.data;
    this.fileSignature = loaded.signature;
  }

  /**
   * Carga la base desde disco o, si no existe, la crea con las campañas iniciales.
   * Un JSON dañado lanza un error para no sobrescribir datos existentes.
   */
  load() {
    let loaded = this.#readFromDisk();
    if (!loaded.data) {
      this.#withWriteLock(() => {
        // Otro proceso pudo crear la base antes de que tomáramos el bloqueo.
        loaded = this.#readFromDisk();
        if (!loaded.data) {
          this.#save({ ...EMPTY_DB(), campaigns: seedCampaigns() });
          loaded = { data: this.data, signature: this.fileSignature };
        }
      });
    }
    this.data = loaded.data;
    this.fileSignature = loaded.signature;
    return this;
  }

  /** Serializa las escrituras entre procesos. Si hay otra en curso, permite reintentar. */
  #withWriteLock(write) {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    const lockPath = `${this.filePath}.lock`;
    const lock = fs.openSync(lockPath, "wx", 0o600);
    try {
      return write();
    } finally {
      try {
        fs.closeSync(lock);
      } finally {
        fs.unlinkSync(lockPath);
      }
    }
  }

  /** Aplica un cambio sobre una copia y la publica solo si se pudo guardar. */
  #mutate(change) {
    return this.#withWriteLock(() => {
      this.#syncFromDisk();
      const next = structuredClone(this.data);
      const result = change(next);
      if (result !== null && result !== false) this.#save(next);
      return result;
    });
  }

  /**
   * Escribe la base de forma atómica: primero un archivo temporal con permisos
   * 0600 y luego un rename, para que nunca quede un JSON a medio escribir.
   */
  #save(data) {
    const temporary = `${this.filePath}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
    try {
      fs.writeFileSync(temporary, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 });
      fs.renameSync(temporary, this.filePath);
      this.data = data;
      this.fileSignature = this.#statSignature();
    } catch (error) {
      try {
        fs.unlinkSync(temporary);
      } catch {
        // El temporal puede no existir si falló antes de crearse.
      }
      throw error;
    }
  }

  /* ------------------------------- Usuarios ------------------------------- */

  /** Devuelve una copia de todos los usuarios (nunca los objetos internos). */
  listUsers() {
    this.#syncFromDisk();
    return this.data.users.map((user) => ({ ...user }));
  }

  /** Busca un usuario por nombre sin distinguir mayúsculas; tolera entradas dañadas. */
  findUserByUsername(username) {
    this.#syncFromDisk();
    const normalized = String(username || "").trim().toLowerCase();
    const user = this.data.users.find(
      (item) => typeof item?.username === "string" && item.username.toLowerCase() === normalized,
    );
    return user ? { ...user } : null;
  }

  /** Busca un usuario por su identificador interno. */
  findUserById(id) {
    this.#syncFromDisk();
    const user = this.data.users.find((item) => item?.id === id);
    return user ? { ...user } : null;
  }

  /** Agrega un usuario nuevo y persiste el cambio. */
  addUser(user) {
    return this.#mutate((data) => {
      data.users.push({ ...user });
      return { ...user };
    });
  }

  /** Aplica un parche a un usuario existente (por ejemplo, contraseña nueva). */
  updateUser(id, patch, { expectedPasswordHash } = {}) {
    return this.#mutate((data) => {
      const user = data.users.find((item) => item?.id === id);
      if (!user || (expectedPasswordHash !== undefined && user.passwordHash !== expectedPasswordHash)) return null;
      Object.assign(user, patch);
      return { ...user };
    });
  }

  /* ------------------------------ Campañas -------------------------------- */

  /** Lista las campañas ordenadas de la más antigua a la más nueva. */
  listCampaigns() {
    this.#syncFromDisk();
    return this.data.campaigns
      .map((campaign) => ({ ...campaign }))
      .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
  }

  /** Crea una campaña con id y fechas nuevas y la guarda en disco. */
  createCampaign({ title, description }) {
    return this.#mutate((data) => {
      const now = new Date().toISOString();
      const campaign = {
        id: crypto.randomUUID(),
        title,
        description,
        createdAt: now,
        updatedAt: now,
      };
      data.campaigns.push(campaign);
      return { ...campaign };
    });
  }

  /** Actualiza título y/o descripción de una campaña; devuelve null si no existe. */
  updateCampaign(id, { title, description }) {
    return this.#mutate((data) => {
      const campaign = data.campaigns.find((item) => item?.id === id);
      if (!campaign) return null;
      if (title !== undefined) campaign.title = title;
      if (description !== undefined) campaign.description = description;
      campaign.updatedAt = new Date().toISOString();
      return { ...campaign };
    });
  }

  /** Elimina una campaña por id; devuelve false si no existía. */
  deleteCampaign(id) {
    return this.#mutate((data) => {
      const index = data.campaigns.findIndex((item) => item?.id === id);
      if (index === -1) return false;
      data.campaigns.splice(index, 1);
      return true;
    });
  }

  /* --------------------------- Colaboraciones ----------------------------- */

  /** Lista las solicitudes de la más reciente a la más antigua (copia profunda de details). */
  listCollaborations() {
    this.#syncFromDisk();
    return this.data.collaborations
      .map((item) => ({ ...item, details: { ...item.details } }))
      .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  }

  /** Registra una solicitud nueva con estado inicial "nueva" y referencia única. */
  createCollaboration({ name, email, type, details }) {
    return this.#mutate((data) => {
      const now = new Date().toISOString();
      const collaboration = {
        id: crypto.randomUUID(),
        reference: generateReference(data.collaborations),
        name,
        email,
        type,
        details: { ...details },
        status: "nueva",
        createdAt: now,
        updatedAt: now,
      };
      data.collaborations.push(collaboration);
      return { ...collaboration, details: { ...collaboration.details } };
    });
  }

  /** Cambia el estado ("nueva"/"revisada") de una solicitud y actualiza la fecha. */
  updateCollaborationStatus(id, status) {
    return this.#mutate((data) => {
      const collaboration = data.collaborations.find((item) => item?.id === id);
      if (!collaboration) return null;
      collaboration.status = status;
      collaboration.updatedAt = new Date().toISOString();
      return { ...collaboration, details: { ...collaboration.details } };
    });
  }

  /** Elimina una solicitud por id; devuelve false si no existía. */
  deleteCollaboration(id) {
    return this.#mutate((data) => {
      const index = data.collaborations.findIndex((item) => item?.id === id);
      if (index === -1) return false;
      data.collaborations.splice(index, 1);
      return true;
    });
  }
}
