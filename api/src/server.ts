import { app } from "./app.js";
import { config } from "./config.js";
import { pool } from "./db.js";

const server = app.listen(config.API_PORT, () => {
  console.info(`MediCore API listening on port ${config.API_PORT}`);
});

let shuttingDown = false;
async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  console.info(`Received ${signal}; shutting down gracefully`);
  const forceExit = setTimeout(() => {
    console.error("Graceful shutdown timed out");
    process.exitCode = 1;
    server.closeAllConnections();
  }, 10_000);
  forceExit.unref();
  server.close(async (error) => {
    try {
      await pool.end();
      if (error) {
        console.error("HTTP server shutdown failed", error);
        process.exitCode = 1;
      }
    } finally {
      clearTimeout(forceExit);
    }
  });
}

process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
