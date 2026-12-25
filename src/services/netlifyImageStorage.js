import { getStore } from "@netlify/blobs";
import { createImageStorage } from "./imageStorage.js";
import { HttpError } from "../utils/http.js";

export function createNetlifyImageStorage(config) {
  const legacy = createImageStorage(config);
  const images = () => getStore({
    name: "postpilot-images",
    region: "ap-southeast-1",
    consistency: "strong",
  });
  const key = (id, format) => `${id}.${format}`;

  return {
    async check() {
      try {
        await images().getMetadata("health-check", { consistency: "strong" });
        return true;
      } catch (error) {
        const reason = error.name || "BlobStorageError";
        console.error("Netlify image storage check failed", reason, error.code || "");
        return { ok: false, reason };
      }
      return { ok: true };
    },

    async write(id, bytes, format) {
      try {
        await images().set(key(id, format), bytes);
        return "netlify";
      } catch (error) {
        console.error("Netlify image write failed", error.name || "Error", error.code || "");
        throw new HttpError(503, "IMAGE_STORAGE_FAILED", "The generated image could not be saved. Try again.");
      }
    },

    async read(id, storage, format) {
      if (storage !== "netlify") return legacy.read(id, storage, format);
      try {
        const bytes = await images().get(key(id, format), { type: "arrayBuffer" });
        if (bytes === null) throw new Error("Image blob not found.");
        return Buffer.from(bytes);
      } catch (error) {
        console.error("Netlify image read failed", error.name || "Error", error.code || "");
        throw new HttpError(503, "IMAGE_UNAVAILABLE", "The image could not be loaded from storage.");
      }
    },

    async remove(id, storage, format) {
      if (storage !== "netlify") return legacy.remove(id, storage, format);
      await images().delete(key(id, format));
    },
  };
}
