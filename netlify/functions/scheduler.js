import { createDatabase } from "../../src/config/db.js";
import { databaseUrl } from "../../src/config/env.js";
import { createScheduler } from "../../src/jobs/scheduler.js";

export default async function handler() {
  const db = createDatabase(databaseUrl());
  try {
    const processed = await createScheduler({ db }).tick();
    return new Response(JSON.stringify({ processed }), {
      headers: { "content-type": "application/json" },
    });
  } finally {
    await db.end();
  }
}

export const config = { schedule: "* * * * *" };
