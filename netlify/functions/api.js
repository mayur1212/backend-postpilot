import serverless from "serverless-http";
import { createApp } from "../../src/app.js";
import { createDatabase } from "../../src/config/db.js";
import { databaseUrl, loadConfig } from "../../src/config/env.js";

const config = loadConfig({ ...process.env, NODE_ENV: "production" });
const db = createDatabase(databaseUrl());
const app = createApp({ db, config });

export const handler = serverless(app);
