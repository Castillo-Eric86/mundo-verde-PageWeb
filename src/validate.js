/* Validación y normalización de entradas del servidor.
   Todos los formularios se validan acá antes de guardar: el navegador puede
   ser evadido, así que estas reglas son la fuente de verdad. */

// Caracteres de control no imprimibles que se eliminan de los textos.
const CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;
// Nombres: letras con tildes/acentos, espacios, apóstrofes, puntos y guiones.
const NAME_PATTERN = /^[\p{L}\p{M}][\p{L}\p{M}\s'.-]*$/u;
// Correo: usuario + dominio con al menos un punto y etiquetas válidas.
const EMAIL_PATTERN =
  /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;

// Valores permitidos en los formularios y en el panel.
export const COLLABORATION_TYPES = ["dinero", "trabajo", "difusion"];
export const WORK_AREAS = ["educacion", "salud", "logistica", "comunicacion"];
export const FREQUENCIES = ["unica", "mensual"];
export const AMOUNT_OPTIONS = ["5000", "10000", "20000", "otro"];
export const COLLABORATION_STATUSES = ["nueva", "revisada"];

export const PASSWORD_MIN_LENGTH = 10;
export const PASSWORD_MAX_LENGTH = 200;

/**
 * Comprueba la política mínima de contraseñas (la misma que usan el panel,
 * el script de restablecimiento y la creación de la cuenta inicial).
 * Devuelve el mensaje de error o null si la contraseña es válida.
 */
export function passwordPolicyError(password, { subject = "La contraseña" } = {}) {
  if (typeof password !== "string" || password.length === 0) {
    return "Ingresá una contraseña.";
  }
  if (password.length < PASSWORD_MIN_LENGTH) {
    return `${subject} debe tener al menos ${PASSWORD_MIN_LENGTH} caracteres.`;
  }
  if (password.length > PASSWORD_MAX_LENGTH) {
    return `${subject} es demasiado larga (máximo ${PASSWORD_MAX_LENGTH} caracteres).`;
  }
  if (!/\p{L}/u.test(password) || !/\d/.test(password)) {
    return `${subject} debe combinar letras y números.`;
  }
  return null;
}

/**
 * Normaliza un texto: forma Unicode NFC, quita caracteres de control, colapsa
 * espacios (o saltos de línea si es multilínea) y recorta a maxLength + 1.
 * Ese +1 permite que los validadores detecten el exceso de longitud.
 */
export function cleanText(value, { multiline = false, maxLength = 1000 } = {}) {
  if (typeof value !== "string") return "";
  let text = value.normalize("NFC").replace(CONTROL_CHARS, "");
  if (multiline) {
    text = text.replace(/\r\n?/g, "\n").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n");
  } else {
    text = text.replace(/\s+/g, " ");
  }
  return text.trim().slice(0, maxLength + 1);
}

/** Comprueba que el cuerpo recibido sea un objeto JSON simple (no array ni null). */
function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/**
 * Acepta enteros reales o cadenas numéricas simples; rechaza booleanos, arreglos
 * y decimales. Normaliza el texto antes de convertirlo para no aceptar "12abc" ni "12.5".
 */
function parseStrictInteger(value) {
  if (typeof value === "number") return Number.isSafeInteger(value) ? value : Number.NaN;
  if (typeof value === "string" && /^\d+$/.test(value.trim())) {
    const parsed = Number(value.trim());
    return Number.isSafeInteger(parsed) ? parsed : Number.NaN;
  }
  return Number.NaN;
}

/** Normaliza opciones de formulario enviadas como texto o como entero seguro. */
function parseOptionValue(value) {
  if (typeof value === "string") return value.trim().toLowerCase();
  if (typeof value === "number" && Number.isSafeInteger(value)) return String(value);
  return "";
}

/**
 * Valida usuario y contraseña del login.
 * No aplica la política de contraseñas nuevas: solo limita longitudes para
 * permitir que el login responda con el mensaje genérico de credenciales.
 */
export function validateLogin(body) {
  const fields = {};
  if (!isPlainObject(body)) return { ok: false, fields: { general: "Datos inválidos." } };

  const username = typeof body.username === "string" ? body.username.trim().toLowerCase() : "";
  const password = typeof body.password === "string" ? body.password : "";

  if (!username) fields.username = "Ingresá tu usuario.";
  else if (username.length > 64) fields.username = "El usuario es demasiado largo.";

  if (!password) fields.password = "Ingresá tu contraseña.";
  else if (password.length > 200) fields.password = "La contraseña es demasiado larga.";

  if (Object.keys(fields).length > 0) return { ok: false, fields };
  return { ok: true, data: { username, password } };
}

/**
 * Valida el formulario de cambio de contraseña del panel:
 * exige la contraseña actual, una nueva que cumpla la política y que sea distinta.
 */
export function validatePasswordChange(body) {
  const fields = {};
  if (!isPlainObject(body)) return { ok: false, fields: { general: "Datos inválidos." } };

  const currentPassword = typeof body.currentPassword === "string" ? body.currentPassword : "";
  const newPassword = typeof body.newPassword === "string" ? body.newPassword : "";

  if (!currentPassword) fields.currentPassword = "Ingresá tu contraseña actual.";
  else if (currentPassword.length > 200) fields.currentPassword = "La contraseña actual es demasiado larga.";

  if (!newPassword) {
    fields.newPassword = "Ingresá una contraseña nueva.";
  } else {
    const policyError = passwordPolicyError(newPassword, { subject: "La contraseña nueva" });
    if (policyError) fields.newPassword = policyError;
    else if (newPassword === currentPassword) {
      fields.newPassword = "La contraseña nueva debe ser distinta de la actual.";
    }
  }

  if (Object.keys(fields).length > 0) return { ok: false, fields };
  return { ok: true, data: { currentPassword, newPassword } };
}

/**
 * Valida una campaña o actividad del panel: título de 3 a 80 caracteres y
 * descripción de 10 a 600, ambos normalizados antes de guardar.
 */
export function validateCampaign(body) {
  const fields = {};
  if (!isPlainObject(body)) return { ok: false, fields: { general: "Datos inválidos." } };

  const title = cleanText(body.title, { maxLength: 80 }).replace(/\s+/g, " ");
  const description = cleanText(body.description, { multiline: true, maxLength: 600 });

  if (title.length < 3) fields.title = "El nombre debe tener al menos 3 caracteres.";
  else if (title.length > 80) fields.title = "El nombre no puede superar los 80 caracteres.";

  if (description.length < 10) fields.description = "La descripción debe tener al menos 10 caracteres.";
  else if (description.length > 600) fields.description = "La descripción no puede superar los 600 caracteres.";

  if (Object.keys(fields).length > 0) return { ok: false, fields };
  return { ok: true, data: { title, description } };
}

/**
 * Valida una solicitud de colaboración según su tipo:
 * - dinero: monto de la lista o personalizado ($100 a $10.000.000) y frecuencia.
 * - trabajo: área permitida y horas semanales (1 a 40).
 * - difusion: descripción de canales (5 a 500 caracteres).
 * Devuelve { ok, data } con los datos normalizados o { ok: false, fields }.
 */
export function validateCollaboration(body) {
  const fields = {};
  if (!isPlainObject(body)) return { ok: false, fields: { general: "Datos inválidos." } };

  const name = cleanText(body.name, { maxLength: 80 });
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const type = typeof body.type === "string" ? body.type.trim().toLowerCase() : "";

  if (name.length < 2) {
    fields.name = "Ingresá tu nombre completo.";
  } else if (name.length > 80) {
    fields.name = "El nombre no puede superar los 80 caracteres.";
  } else if (!NAME_PATTERN.test(name) || (name.match(/\p{L}/gu) || []).length < 2) {
    fields.name = "El nombre solo puede contener letras, espacios, apóstrofes, puntos y guiones.";
  }

  if (!email) fields.email = "Ingresá tu correo electrónico.";
  else if (email.length > 120) fields.email = "El correo es demasiado largo.";
  else if (!EMAIL_PATTERN.test(email) || email.includes("..")) fields.email = "Ingresá un correo electrónico válido.";

  if (!COLLABORATION_TYPES.includes(type)) {
    fields.type = "Seleccioná cómo querés colaborar.";
  }

  let details = null;

  if (type === "dinero" && !fields.type) {
    const amountOption = parseOptionValue(body.amount);
    const frequency = typeof body.frequency === "string" ? body.frequency.trim().toLowerCase() : "";

    if (!AMOUNT_OPTIONS.includes(amountOption)) {
      fields.amount = "Seleccioná un monto para donar.";
    }

    if (!FREQUENCIES.includes(frequency)) {
      fields.frequency = "Seleccioná la frecuencia de la donación.";
    }

    let amount = null;
    if (AMOUNT_OPTIONS.includes(amountOption)) {
      if (amountOption === "otro") {
        const custom = parseStrictInteger(body.customAmount);
        if (!Number.isInteger(custom) || custom < 100 || custom > 10000000) {
          fields.customAmount = "Ingresá un monto entero entre $100 y $10.000.000.";
        } else {
          amount = custom;
        }
      } else {
        amount = Number(amountOption);
      }
    }

    if (Object.keys(fields).length === 0) {
      details = { amount, custom: amountOption === "otro", frequency };
    }
  }

  if (type === "trabajo" && !fields.type) {
    const area = typeof body.area === "string" ? body.area.trim().toLowerCase() : "";
    const hoursPerWeek = parseStrictInteger(body.hoursPerWeek);

    if (!WORK_AREAS.includes(area)) fields.area = "Seleccioná un área en la que puedas colaborar.";
    if (!Number.isInteger(hoursPerWeek) || hoursPerWeek < 1 || hoursPerWeek > 40) {
      fields.hoursPerWeek = "Ingresá una disponibilidad entre 1 y 40 horas por semana.";
    }

    if (Object.keys(fields).length === 0) details = { area, hoursPerWeek };
  }

  if (type === "difusion" && !fields.type) {
    const channel = cleanText(body.channel, { multiline: true, maxLength: 500 });
    if (channel.length < 5) fields.channel = "Contanos un poco más sobre tus canales de difusión (mínimo 5 caracteres).";
    else if (channel.length > 500) fields.channel = "El texto no puede superar los 500 caracteres.";
    if (Object.keys(fields).length === 0) details = { channel };
  }

  if (Object.keys(fields).length > 0) return { ok: false, fields };
  return { ok: true, data: { name, email, type, details } };
}

/** Valida el estado de una solicitud: solo "nueva" o "revisada". */
export function validateCollaborationStatus(body) {
  const fields = {};
  if (!isPlainObject(body)) return { ok: false, fields: { general: "Datos inválidos." } };
  const status = typeof body.status === "string" ? body.status.trim().toLowerCase() : "";
  if (!COLLABORATION_STATUSES.includes(status)) {
    return { ok: false, fields: { status: "Estado inválido." } };
  }
  return { ok: true, data: { status } };
}
