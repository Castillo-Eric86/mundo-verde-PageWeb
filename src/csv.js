/* Exportación de solicitudes de colaboración a CSV compatible con Excel. */

// Etiquetas legibles para reemplazar los códigos internos en el archivo.
const TYPE_LABELS = {
  dinero: "Donación",
  trabajo: "Trabajo voluntario",
  difusion: "Difusión",
};

const AREA_LABELS = {
  educacion: "Educación",
  salud: "Salud",
  logistica: "Logística",
  comunicacion: "Comunicación",
};

const STATUS_LABELS = {
  nueva: "Nueva",
  revisada: "Revisada",
};

/** Evita inyección de fórmulas al abrir el CSV en planillas de cálculo. */
export function csvCell(value) {
  let text = value === null || value === undefined ? "" : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  if (/[",\r\n]/.test(text)) text = `"${text.replace(/"/g, '""')}"`;
  return text;
}

/** Arma el texto de detalle de una solicitud según su tipo (monto, área u horas, canales). */
export function describeCollaborationDetails(type, details = {}) {
  if (type === "dinero") {
    const amount = new Intl.NumberFormat("es-AR").format(Number(details.amount) || 0);
    const frequency = details.frequency === "mensual" ? "Mensual" : "Por única vez";
    return `$${amount} · ${frequency}`;
  }
  if (type === "trabajo") {
    const area = AREA_LABELS[details.area] || details.area || "Sin área";
    return `${area} · ${details.hoursPerWeek} h/semana`;
  }
  if (type === "difusion") {
    return String(details.channel || "").replace(/\s+/g, " ");
  }
  return "";
}

/**
 * Genera el CSV completo con encabezado, filas escapadas y BOM UTF-8
 * para que Excel reconozca las tildes y las eñes correctamente.
 */
export function collaborationsToCsv(collaborations) {
  const header = ["Referencia", "Fecha", "Estado", "Nombre", "Correo", "Tipo", "Detalle"];
  const rows = collaborations.map((item) => [
    item.reference,
    item.createdAt,
    STATUS_LABELS[item.status] || item.status,
    item.name,
    item.email,
    TYPE_LABELS[item.type] || item.type,
    describeCollaborationDetails(item.type, item.details),
  ]);

  const lines = [header, ...rows].map((row) => row.map(csvCell).join(","));
  return `\uFEFF${lines.join("\r\n")}\r\n`;
}
