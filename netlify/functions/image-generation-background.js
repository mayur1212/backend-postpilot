import { connectLambda, getStore } from "@netlify/blobs";
import jwt from "jsonwebtoken";
import { createDatabase } from "../../src/config/db.js";
import { databaseUrl, loadConfig } from "../../src/config/env.js";
import { jwtOptions } from "../../src/services/authService.js";
import { createCloudflareAI } from "../../src/services/cloudflareAI.js";
import { createAI } from "../../src/services/openaiService.js";
import { createNetlifyImageStorage } from "../../src/services/netlifyImageStorage.js";
import { requireBusiness } from "../../src/controllers/businessController.js";
import { imageFormat } from "../../src/utils/images.js";

export const config = { background: true };

const jobs = () => getStore({ name: "postpilot-image-jobs", region: "ap-southeast-1" });

export async function handler(event) {
  connectLambda(event);
  let jobId;
  let userId;
  try {
    const body = JSON.parse(event.body || "{}");
    const claims = jwt.verify(body.token, process.env.JWT_SECRET, {
      ...jwtOptions, algorithms: ["HS256"],
    });
    if (claims.purpose !== "image-generation" || !claims.sub || !claims.jti || !claims.input) {
      throw new Error("Invalid image job token");
    }
    jobId = claims.jti;
    userId = claims.sub;
    const config = loadConfig({
      ...process.env, NODE_ENV: "production", TRUST_PROXY: "1", WEB_COOKIE_SAME_SITE: "none",
      CLIENT_URL: [process.env.CLIENT_URL, "http://localhost:8081", "http://127.0.0.1:8081"].filter(Boolean).join(","),
    });
    const db = createDatabase(databaseUrl());
    try {
      const business = await requireBusiness(db, userId);
      const ai = config.aiProvider === "cloudflare" ? createCloudflareAI(config) : createAI(config);
      const storage = createNetlifyImageStorage(config);
      const bytes = await ai.image(business, claims.input, Boolean(claims.regenerate));
      const format = imageFormat(bytes);
      await storage.write(jobId, bytes, format);
      await db.query("INSERT INTO generated_images(id,user_id,storage,format) VALUES ($1,$2,$3,$4)", [jobId, userId, "netlify", format]);
      await jobs().set(`${jobId}/result`, JSON.stringify({
        jobId, userId, status: "completed", imageId: jobId, imageUrl: `/api/media/${jobId}`,
      }));
    } finally {
      await db.end();
    }
  } catch (error) {
    console.error("Background image generation failed", error.name || "Error", error.code || "");
    if (jobId && userId) {
      const message = error.status >= 400 && error.status < 500 ? error.message : "Image generation failed. Try again.";
      await jobs().set(`${jobId}/error`, JSON.stringify({ jobId, userId, status: "failed", message }));
    }
  }
  return { statusCode: 202, body: "Accepted" };
}
