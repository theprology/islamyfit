import { config } from "./config.js";
import { openStore, seedDemo } from "./store.js";
import { createApp } from "./app.js";
const cfg = config(),
  db = openStore(cfg.dbPath);
if (cfg.demo) seedDemo(db);
const server = createApp(db, cfg).listen(cfg.port, "0.0.0.0", () =>
  console.log(
    `Islamyfit API listening on port ${cfg.port} (${cfg.demo ? "demo" : "live"} mode)`,
  ),
);
function shutdown() {
  server.close(() => {
    db.close();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10000).unref();
}
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
