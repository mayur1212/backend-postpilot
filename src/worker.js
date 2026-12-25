import { createDatabase } from "./config/db.js";
import { databaseUrl } from "./config/env.js";
import { createScheduler, startScheduler } from "./jobs/scheduler.js";

const db = createDatabase(databaseUrl());
const stop = startScheduler(createScheduler({ db }));
console.log("PostPilot scheduler is running every minute.");
async function shutdown() {
  await stop();
  await db.end();
}
process.once("SIGTERM", shutdown);
process.once("SIGINT", shutdown);
