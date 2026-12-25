import "dotenv/config";
import { resolve } from "node:path";

export function databaseUrl() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required.");
  return process.env.DATABASE_URL;
}

export function loadConfig(env = process.env) {
  const production = env.NODE_ENV === "production";
  const jwtSecret = env.JWT_SECRET;
  if (!jwtSecret || Buffer.byteLength(jwtSecret) < 32) {
    throw new Error("JWT_SECRET must contain at least 32 bytes.");
  }

  const duration = /^(\d+)([smhd])$/.exec(env.JWT_EXPIRES_IN || "1d");
  const ttl = duration && Number(duration[1]) * { s: 1, m: 60, h: 3600, d: 86400 }[duration[2]];
  if (!ttl || ttl < 60 || ttl > 604800) {
    throw new Error("JWT_EXPIRES_IN must be between 1m and 7d, for example 1d.");
  }

  const origins = (env.CLIENT_URL || (production ? "" : "http://localhost:8081,http://127.0.0.1:8081"))
    .split(",").map((value) => value.trim()).filter(Boolean);
  if (origins.some((origin) => {
    try {
      const url = new URL(origin);
      return !["http:", "https:"].includes(url.protocol) || url.origin !== origin;
    } catch {
      return true;
    }
  })) throw new Error("CLIENT_URL must contain comma-separated origins without a trailing slash.");

  const cloudinary = {
    cloud_name: env.CLOUDINARY_CLOUD_NAME,
    api_key: env.CLOUDINARY_API_KEY,
    api_secret: env.CLOUDINARY_API_SECRET,
  };
  const cloudValues = Object.values(cloudinary);
  if (cloudValues.some(Boolean) && !cloudValues.every(Boolean)) {
    throw new Error("Set all three Cloudinary variables or leave them empty.");
  }

  const sameSite = env.WEB_COOKIE_SAME_SITE || "lax";
  if (!["lax", "none"].includes(sameSite) || (sameSite === "none" && !production)) {
    throw new Error("WEB_COOKIE_SAME_SITE must be lax, or none on HTTPS in production.");
  }
  const port = Number(env.PORT || 5000);
  const trustProxy = Number(env.TRUST_PROXY || 0);
  if (!Number.isInteger(port) || port < 1 || port > 65535 || !Number.isInteger(trustProxy) || trustProxy < 0) {
    throw new Error("PORT and TRUST_PROXY must contain valid integers.");
  }

  const cloudflareAI = {
    accountId: env.CLOUDFLARE_ACCOUNT_ID?.trim(),
    apiToken: env.CLOUDFLARE_API_TOKEN?.trim(),
    textModel: env.CLOUDFLARE_TEXT_MODEL?.trim() || "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
    imageModel: env.CLOUDFLARE_IMAGE_MODEL?.trim() || "@cf/black-forest-labs/flux-1-schnell",
  };
  const aiProvider = env.AI_PROVIDER?.trim() || (cloudflareAI.accountId ? "cloudflare" : "openai");
  if (!["openai", "cloudflare"].includes(aiProvider)) {
    throw new Error("AI_PROVIDER must be openai or cloudflare.");
  }

  return {
    port,
    host: env.HOST || "0.0.0.0",
    trustProxy,
    production,
    origins,
    jwtSecret,
    jwtTtl: ttl,
    sameSite,
    aiProvider,
    cloudflareAI,
    openAIKey: env.OPENAI_API_KEY,
    textModel: env.OPENAI_TEXT_MODEL || "gpt-4.1-mini",
    imageModel: env.OPENAI_IMAGE_MODEL || "gpt-image-2.5-flare",
    imageDirectory: resolve(env.IMAGE_STORAGE_DIR || "storage/images"),
    cloudinary: cloudValues.every(Boolean) ? cloudinary : null,
  };
}
