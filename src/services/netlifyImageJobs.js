import { randomUUID } from "node:crypto";
import jwt from "jsonwebtoken";
import { getStore } from "@netlify/blobs";
import { jwtOptions } from "./authService.js";
import { HttpError, notFound } from "../utils/http.js";

export function createNetlifyImageJobs(config, fetcher = fetch) {
  const jobs = () => getStore({ name: "postpilot-image-jobs", region: "ap-southeast-1" });

  return {
    async start(userId, input, regenerate) {
      const id = randomUUID();
      await jobs().set(`${id}/pending`, JSON.stringify({ userId, status: "pending", createdAt: Date.now() }));
      const token = jwt.sign({ purpose: "image-generation", input, regenerate }, config.jwtSecret, {
        ...jwtOptions, algorithm: "HS256", subject: userId, jwtid: id, expiresIn: "1h",
      });
      const siteUrl = process.env.DEPLOY_PRIME_URL || process.env.URL;
      if (!siteUrl) throw new HttpError(503, "IMAGE_JOBS_UNAVAILABLE", "Image generation is unavailable. Try again shortly.");
      try {
        const response = await fetcher(new URL("/.netlify/functions/image-generation-background", siteUrl), {
          method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token }),
          signal: AbortSignal.timeout(10000),
        });
        if (!response.ok && response.status !== 202) throw new Error(`Background function returned ${response.status}`);
      } catch (error) {
        console.error("Could not queue image generation", error.name || "Error", error.code || "");
        await jobs().set(`${id}/error`, JSON.stringify({ userId, status: "failed", message: "Image generation could not start. Try again." }));
        throw new HttpError(503, "IMAGE_JOB_START_FAILED", "Image generation could not start. Try again.");
      }
      return { jobId: id, status: "pending" };
    },

    async get(userId, id) {
      const store = jobs();
      const result = await store.get(`${id}/result`, { type: "json" });
      if (result?.userId === userId) return result;
      const error = await store.get(`${id}/error`, { type: "json" });
      if (error?.userId === userId) return error;
      const pending = await store.get(`${id}/pending`, { type: "json" });
      if (pending?.userId === userId) return { jobId: id, status: "pending" };
      throw notFound("Image generation job not found.");
    },
  };
}
