/**
 * Punto de entrada del servidor de Mundo Verde.
 * Carga .env, abre la base JSON, crea la cuenta inicial si hace falta,
 * arma la aplicación HTTP y empieza a escuchar.
 */
import http from "node:http";
import path from "node:path";
import { createApp } from "./src/app.js";
import { ensureAdminAccount } from "./src/bootstrap.js";
import { loadConfig, ROOT_DIR } from "./src/config.js";
import { loadEnvFile } from "./src/env.js";
import { Store } from "./src/store.js";

// Las variables del .env se cargan antes de leer la configuración.
loadEnvFile(path.join(ROOT_DIR, ".env"));

/** Arranca la configuración, la base, la cuenta inicial y el servidor HTTP. */
async function main() {
  const config = loadConfig();
  const store = new Store(config.dataFile).load();
  const admin = await ensureAdminAccount(store, config);
  const app = await createApp({ config, store });

  const server = http.createServer(app.handler);
  // Límites para cortar conexiones lentas o colgadas (slowloris).
  server.headersTimeout = 15_000;
  server.requestTimeout = 30_000;
  server.keepAliveTimeout = 5_000;

  // Limpieza periódica de sesiones vencidas y contadores de intentos viejos.
  const cleanupTimer = setInterval(() => {
    app.sessions.cleanup();
    app.limiter.cleanup();
  }, 10 * 60 * 1000);
  cleanupTimer.unref();

  // Errores típicos al levantar el puerto (por ejemplo, puerto ocupado).
  server.on("error", (error) => {
    if (error.code === "EADDRINUSE") {
      console.error(`El puerto ${config.port} ya está en uso. Probá con otro: PORT=3001 npm start`);
    } else {
      console.error("No se pudo iniciar el servidor:", error.message);
    }
    process.exit(1);
  });

  // Aviso por consola con las direcciones y, en el primer arranque, la clave generada.
  server.listen(config.port, config.host, () => {
    const address = server.address();
    const port = typeof address === "object" && address ? address.port : config.port;
    const localHost = ["0.0.0.0", "::", "127.0.0.1"].includes(config.host) ? "localhost" : config.host;
    const url = `http://${localHost.includes(":") ? `[${localHost}]` : localHost}:${port}`;

    console.log("");
    console.log("  Mundo Verde — sitio web iniciado");
    console.log(`  Sitio:  ${url}`);
    console.log(`  Panel:  ${url}/admin.html`);

    if (admin.created) {
      console.log("");
      console.log("  Cuenta de administración creada en esta primera ejecución:");
      console.log(`    Usuario:    ${admin.username}`);
      if (admin.generated) {
        console.log(`    Contraseña: ${admin.password}`);
        console.log("    Anotá la contraseña ahora: se muestra una única vez y solo se guarda cifrada.");
        console.log("    Podés cambiarla desde el panel o con: npm run reset-password -- admin \"NuevaClave123\"");
      } else {
        console.log("    Contraseña: la definida en ADMIN_PASSWORD (.env)");
      }
    }

    if (config.production && !config.cookieSecure) {
      console.log("");
      console.log("  Aviso: NODE_ENV=production pero COOKIE_SECURE está desactivado. Usá HTTPS en producción.");
    }
    console.log("");

    // La contraseña generada solo se muestra en esta salida de consola.
    if (admin.generated) admin.password = null;
  });

  // Cierre ordenado con Ctrl+C o SIGTERM: corta conexiones inactivas y, si
  // alguna queda colgada más de 3 segundos, la cierra a la fuerza.
  let shuttingDown = false;
  const shutdown = () => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log("\nCerrando Mundo Verde...");
    server.close(() => process.exit(0));
    server.closeIdleConnections?.();
    setTimeout(() => {
      server.closeAllConnections?.();
      process.exit(0);
    }, 3000).unref();
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((error) => {
  console.error(`No se pudo iniciar Mundo Verde: ${error.message}`);
  process.exit(1);
});
