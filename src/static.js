import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

// Tipos MIME permitidos: cualquier extensión fuera de esta lista responde 404.
const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".mp4": "video/mp4",
  ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
};

// Archivos de texto que se comprimen con Brotli o gzip al vuelo.
const COMPRESSIBLE = new Set([".html", ".css", ".js", ".mjs", ".json", ".svg", ".txt", ".xml"]);
// Recursos binarios que casi nunca cambian: se cachean una semana en el navegador.
const LONG_CACHE = new Set([".png", ".jpg", ".jpeg", ".webp", ".ico", ".woff2", ".mp4"]);

// Tamaño mínimo para comprimir: los archivos muy chicos no compensan el costo.
const COMPRESSION_MIN_SIZE = 1024;

/** Define el encabezado Cache-Control según la extensión y si es contenido privado. */
function cacheControlFor(ext, noStore) {
  if (noStore) return "no-store";
  if (LONG_CACHE.has(ext)) return "public, max-age=604800";
  return "no-cache";
}

/**
 * Elige el mejor formato de compresión aceptado por el cliente según
 * Accept-Encoding y sus factores de calidad (q). Prefiere Brotli sobre gzip
 * cuando ambos tienen la misma prioridad y respeta q=0 como rechazo.
 * Devuelve "br", "gzip" o null (sin compresión).
 */
function selectEncoding(header) {
  if (typeof header !== "string" || !header.trim()) return null;

  // Recorre los formatos y sus factores q (sin q explícito, vale 1).
  const scores = new Map();
  for (const part of header.split(",")) {
    const [rawName, ...params] = part.trim().split(";");
    const name = rawName.trim().toLowerCase();
    if (!name) continue;
    let quality = 1;
    for (const param of params) {
      const [key, rawValue] = param.trim().split("=");
      if (key && key.trim().toLowerCase() === "q" && rawValue !== undefined) {
        const parsed = Number(rawValue.trim());
        if (Number.isFinite(parsed)) quality = parsed;
      }
    }
    scores.set(name, Math.max(0, Math.min(1, quality)));
  }

  const wildcard = scores.has("*") ? scores.get("*") : 0;
  const brQuality = scores.has("br") ? scores.get("br") : wildcard;
  const gzipQuality = scores.has("gzip") ? scores.get("gzip") : wildcard;

  // Solo se usa Brotli si el cliente lo nombró explícitamente y no lo rechazó;
  // así los clientes viejos que mandan "*" reciben gzip, que es más compatible.
  if (scores.has("br") && brQuality > 0 && brQuality >= gzipQuality) return "br";
  if (gzipQuality > 0) return "gzip";
  return null;
}

/**
 * Interpreta un encabezado Range de un solo tramo (por ejemplo "bytes=0-99"
 * o "bytes=-500"). Devuelve null si no se envió, { invalid: true } si es
 * inválido (para responder 416) o { start, end } con índices inclusivos.
 */
function parseRange(header, size) {
  if (typeof header !== "string") return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match) return { invalid: true };
  const [, rawStart, rawEnd] = match;
  if (rawStart === "" && rawEnd === "") return { invalid: true };

  let start;
  let end;
  if (rawStart === "") {
    const suffix = Number(rawEnd);
    if (!Number.isSafeInteger(suffix) || suffix <= 0) return { invalid: true };
    start = Math.max(size - suffix, 0);
    end = size - 1;
  } else {
    start = Number(rawStart);
    end = rawEnd === "" ? size - 1 : Number(rawEnd);
  }
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || start > end || start >= size) {
    return { invalid: true };
  }
  return { start, end: Math.min(end, size - 1) };
}

/** Compara If-None-Match (una lista de ETags, o "*") de forma débil. */
function etagMatches(header, etag) {
  if (typeof header !== "string" || !header.trim()) return false;
  if (header.trim() === "*") return true;
  const target = etag.replace(/^W\//, "");
  return header.split(",").some((candidate) => candidate.trim().replace(/^W\//, "") === target);
}

/** Respuesta de texto simple sin caché (errores del servidor estático). */
function sendPlain(res, status, message, headers = {}) {
  const body = Buffer.from(message, "utf8");
  res.writeHead(status, {
    "Content-Type": "text/plain; charset=utf-8",
    "Content-Length": body.length,
    "Cache-Control": "no-store",
    ...headers,
  });
  res.end(body);
}

/**
 * Crea el manejador de archivos estáticos limitado a `publicDir`.
 * Mantiene una caché en memoria del contenido comprimido (Brotli y gzip) para
 * no volver a comprimir los mismos archivos en cada pedido.
 */
export function createStaticHandler({ publicDir }) {
  const resolvedRoot = path.resolve(publicDir);
  const compressionCache = new Map();
  // Tope de entradas en caché para no acumular memoria con el tiempo.
  const COMPRESSION_CACHE_MAX_ENTRIES = 128;

  /**
   * Devuelve el contenido comprimido en el formato pedido, reutilizando la
   * caché en memoria por formato, ruta, tamaño y fecha de modificación.
   */
  function compressedContent(encoding, filePath, stat) {
    const key = `${encoding}:${filePath}:${stat.size}:${Math.trunc(stat.mtimeMs)}`;
    const cached = compressionCache.get(key);
    if (cached) return cached;

    const source = fs.readFileSync(filePath);
    const compressed =
      encoding === "br"
        ? zlib.brotliCompressSync(source, {
            params: {
              [zlib.constants.BROTLI_PARAM_QUALITY]: 6,
              [zlib.constants.BROTLI_PARAM_MODE]: zlib.constants.BROTLI_MODE_TEXT,
              [zlib.constants.BROTLI_PARAM_SIZE_HINT]: source.length,
            },
          })
        : zlib.gzipSync(source, { level: 9 });

    if (compressionCache.size >= COMPRESSION_CACHE_MAX_ENTRIES) {
      const oldestKey = compressionCache.keys().next().value;
      compressionCache.delete(oldestKey);
    }
    compressionCache.set(key, compressed);
    return compressed;
  }

  /**
   * Envía un archivo con ETag, Last-Modified, soporte de Range, HEAD y
   * compresión Brotli/gzip. Devuelve false si el archivo ya no se puede leer
   * (para responder 404).
   */
  function sendFile(req, res, filePath, { status = 200, noStore = false, extraHeaders = {} } = {}) {
    const ext = path.extname(filePath).toLowerCase();
    const mime = MIME_TYPES[ext] || "application/octet-stream";
    let stat;
    try {
      stat = fs.statSync(filePath);
    } catch {
      return false;
    }
    if (!stat.isFile()) return false;

    const etag = `W/"${stat.size.toString(16)}-${Math.trunc(stat.mtimeMs).toString(16)}"`;
    const compressible = COMPRESSIBLE.has(ext);
    const baseHeaders = {
      "Content-Type": mime,
      "Cache-Control": cacheControlFor(ext, noStore),
      ETag: etag,
      "Last-Modified": stat.mtime.toUTCString(),
      "Accept-Ranges": "bytes",
      ...(compressible ? { Vary: "Accept-Encoding" } : {}),
      ...extraHeaders,
    };

    // Solo las respuestas 200 pueden revalidarse con 304; la página 404 siempre se envía.
    if (status === 200 && etagMatches(req.headers["if-none-match"], etag)) {
      res.writeHead(304, baseHeaders);
      res.end();
      return true;
    }

    const rangeHeader = req.headers.range;
    if (rangeHeader && status === 200) {
      const range = parseRange(rangeHeader, stat.size);
      if (range?.invalid) {
        res.writeHead(416, {
          ...baseHeaders,
          "Content-Range": `bytes */${stat.size}`,
          "Content-Length": 0,
        });
        res.end();
        return true;
      }
      if (range) {
        const length = range.end - range.start + 1;
        res.writeHead(206, {
          ...baseHeaders,
          "Content-Range": `bytes ${range.start}-${range.end}/${stat.size}`,
          "Content-Length": length,
        });
        if (req.method === "HEAD") {
          res.end();
          return true;
        }
        const stream = fs.createReadStream(filePath, { start: range.start, end: range.end });
        stream.on("error", () => res.destroy());
        stream.pipe(res);
        return true;
      }
    }

    // Solo se comprimen archivos de texto lo bastante grandes y según lo que acepte el cliente.
    const encoding =
      compressible && stat.size >= COMPRESSION_MIN_SIZE ? selectEncoding(req.headers["accept-encoding"]) : null;

    if (encoding) {
      let compressed;
      try {
        compressed = compressedContent(encoding, filePath, stat);
      } catch {
        return false;
      }
      res.writeHead(status, {
        ...baseHeaders,
        "Content-Encoding": encoding,
        "Content-Length": compressed.length,
      });
      res.end(req.method === "HEAD" ? undefined : compressed);
      return true;
    }

    res.writeHead(status, {
      ...baseHeaders,
      "Content-Length": stat.size,
    });
    if (req.method === "HEAD") {
      res.end();
      return true;
    }
    const stream = fs.createReadStream(filePath);
    stream.on("error", () => res.destroy());
    stream.pipe(res);
    return true;
  }

  /** Responde 404 usando la página personalizada si existe, o texto plano como respaldo. */
  function sendNotFound(req, res) {
    const custom = path.join(resolvedRoot, "404.html");
    if (fs.existsSync(custom)) {
      if (sendFile(req, res, custom, { status: 404, noStore: true })) return;
    }
    sendPlain(res, 404, "404 · Página no encontrada");
  }

  /**
   * Sirve archivos estáticos de `public/` de forma segura.
   * Decodifica la ruta una sola vez, rechaza segmentos ocultos o de navegación
   * (".", "..", ".env"), valida la extensión y evita salir de la carpeta pública.
   * Devuelve true si la petición fue atendida.
   */
  function serve(req, res, urlPath, options = {}) {
    if (req.method !== "GET" && req.method !== "HEAD") {
      sendPlain(res, 405, "Método no permitido.", { Allow: "GET, HEAD" });
      return true;
    }

    let decoded;
    try {
      decoded = decodeURIComponent(urlPath);
    } catch {
      sendPlain(res, 400, "Solicitud inválida.");
      return true;
    }

    // Bytes nulos o barras invertidas nunca corresponden a un archivo legítimo.
    if (decoded.includes("\0") || decoded.includes("\\")) {
      sendNotFound(req, res);
      return true;
    }

    // La raíz sirve la portada.
    if (decoded === "/" || decoded === "") decoded = "/index.html";

    const segments = decoded.split("/").filter((segment) => segment.length > 0);
    if (
      segments.length === 0 ||
      segments.some((segment) => segment === "." || segment === ".." || segment.startsWith("."))
    ) {
      sendNotFound(req, res);
      return true;
    }

    // Se resuelve la ruta final y se confirma que quede dentro de public/.
    const filePath = path.resolve(resolvedRoot, ...segments);
    if (filePath !== resolvedRoot && !filePath.startsWith(resolvedRoot + path.sep)) {
      sendNotFound(req, res);
      return true;
    }

    // Solo se sirven extensiones conocidas (evita exponer archivos sin extensión o raros).
    const ext = path.extname(filePath).toLowerCase();
    if (!Object.hasOwn(MIME_TYPES, ext)) {
      sendNotFound(req, res);
      return true;
    }

    let stat;
    try {
      stat = fs.statSync(filePath);
    } catch {
      sendNotFound(req, res);
      return true;
    }
    if (!stat.isFile()) {
      sendNotFound(req, res);
      return true;
    }

    if (!sendFile(req, res, filePath, options)) {
      sendNotFound(req, res);
    }
    return true;
  }

  return { serve, sendNotFound, resolvedRoot };
}
