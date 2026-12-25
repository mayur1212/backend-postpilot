import serverless from "serverless-http";
import { connectLambda } from "@netlify/blobs";
import { createApp } from "../../src/app.js";
import { createDatabase } from "../../src/config/db.js";
import { databaseUrl, loadConfig } from "../../src/config/env.js";
import { createNetlifyImageStorage } from "../../src/services/netlifyImageStorage.js";
import { createNetlifyImageJobs } from "../../src/services/netlifyImageJobs.js";

const config = loadConfig({
  ...process.env,
  NODE_ENV: "production",
  TRUST_PROXY: "1",
  WEB_COOKIE_SAME_SITE: "none",
  CLIENT_URL: [
    process.env.CLIENT_URL,
    "http://localhost:8081",
    "http://localhost:3000",
    "http://127.0.0.1:8081",
    "https://tangerine-marzipan-1187f3.netlify.app",
  ].filter(Boolean).join(","),
});
const db = createDatabase(databaseUrl());
const app = createApp({ db, config, storage: createNetlifyImageStorage(config), imageJobs: createNetlifyImageJobs(config) });

// Preserve image bytes through the Lambda response envelope. Without this,
// serverless-http decodes JPEG/PNG as UTF-8 and browsers receive corrupt images.
const handleRequest = serverless(app, { binary: ["image/*"] });

export function handler(event, context) {
  connectLambda(event);
  return handleRequest(event, context);
}
