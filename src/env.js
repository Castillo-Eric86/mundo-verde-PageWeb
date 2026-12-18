import fs from "node:fs";

/**
 * Carga un archivo .env sencillo (KEY=VALUE) sin dependencias externas.
 * Las variables ya definidas en el entorno tienen prioridad.
 */
export function loadEnvFile(filePath) {
  if (!filePath || !fs.existsSync(filePath)) return;

  let content;
  try {
    content = fs.readFileSync(filePath, "utf8");
  } catch {
    return;
  }

  // Se recorre línea por línea con un formato KEY=VALOR sencillo, sin expansiones.
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;

    // Se acepta el prefijo opcional "export ".
    const normalized = line.startsWith("export ") ? line.slice(7).trim() : line;
    const eq = normalized.indexOf("=");
    if (eq <= 0) continue;

    const key = normalized.slice(0, eq).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;

    // Comillas simples o dobles protegen espacios y signos; si no hay comillas,
    // un " #" marca un comentario al final de la línea.
    let value = normalized.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"') && value.length >= 2) ||
      (value.startsWith("'") && value.endsWith("'") && value.length >= 2)
    ) {
      value = value.slice(1, -1);
    } else {
      // Comentario al final de una línea sin comillas: KEY=valor # comentario
      const hash = value.indexOf(" #");
      if (hash !== -1) value = value.slice(0, hash).trim();
    }

    // Las variables ya definidas en el entorno real tienen prioridad sobre .env.
    if (!(key in process.env)) process.env[key] = value;
  }
}
