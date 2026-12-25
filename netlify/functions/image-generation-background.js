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
import { HttpError } from "../../src/utils/http.js";

export const config = { background: true };

const jobs = () => getStore({ name: "postpilot-image-jobs", region: "ap-southeast-1" });

export async function handler(event) {
  connectLambda(event);
  let jobId;
  let userId;
  let stage = "verify job";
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
    stage = "connect database";
    const db = createDatabase(databaseUrl());
    try {
      stage = "load business profile";
      const business = await requireBusiness(db, userId);
      stage = "generate image with AI";
      const ai = config.aiProvider === "cloudflare" ? createCloudflareAI(config) : createAI(config);
      const storage = createNetlifyImageStorage(config);
      const bytes = await ai.image(business, claims.input, Boolean(claims.regenerate));
      const format = imageFormat(bytes);
      stage = "save image to Netlify Blobs";
      await storage.write(jobId, bytes, format);
      stage = "save image record to database";
      await db.query("INSERT INTO generated_images(id,user_id,storage,format) VALUES ($1,$2,$3,$4)", [jobId, userId, "netlify", format]);
      stage = "publish image result";
      await jobs().set(`${jobId}/result`, JSON.stringify({
        jobId, userId, status: "completed", imageId: jobId, imageUrl: `/api/media/${jobId}`,
      }));
    } finally {
      await db.end();
    }
  } catch (error) {
    console.error("Background image generation failed", stage, error.name || "Error", error.code || "");
    if (jobId && userId) {
      const visibleAIError = error instanceof HttpError && (error.code.startsWith("AI_") || error.code === "IMAGE_STORAGE_FAILED");
      const message = (error.status >= 400 && error.status < 500) || visibleAIError
        ? error.message : "Image generation failed. Try again.";
      await jobs().set(`${jobId}/error`, JSON.stringify({ jobId, userId, status: "failed", message }));
    }
  }
  return { statusCode: 202, body: "Accepted" };
}
