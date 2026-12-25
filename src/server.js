import { createApp } from "./app.js";
import { createDatabase } from "./config/db.js";
import { databaseUrl, loadConfig } from "./config/env.js";

const config = loadConfig();
const db = createDatabase(databaseUrl());
const server = createApp({ db, config }).listen(config.port, config.host, () => {
  console.log(`PostPilot API listening at ${config.host}:${config.port}`);
});
server.requestTimeout = 240000;
function shutdown() {
  server.close(async () => { await db.end(); });
}
process.once("SIGTERM", shutdown);
process.once("SIGINT", shutdown);
