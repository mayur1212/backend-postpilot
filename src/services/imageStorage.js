import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { v2 as cloudinary } from "cloudinary";
import { HttpError } from "../utils/http.js";

const folder = "postpilot";

export function createImageStorage(config) {
  const localFile = (id, format) => join(config.imageDirectory, `${id}.${format}`);
  const publicId = (id) => `${folder}/${id}`;
  if (config.cloudinary) cloudinary.config({ ...config.cloudinary, secure: true });

  return {
    async write(id, bytes, format) {
      try {
        if (!config.cloudinary) {
          await mkdir(config.imageDirectory, { recursive: true });
          await writeFile(localFile(id, format), bytes, { flag: "wx" });
          return "local";
        }

        await new Promise((resolve, reject) => {
          const upload = cloudinary.uploader.upload_stream({
            public_id: publicId(id), resource_type: "image", type: "authenticated",
            format, overwrite: false, timeout: 30000,
          }, (error, result) => error ? reject(error) : resolve(result));
          upload.on("error", reject);
          upload.end(bytes);
        });
        return "cloudinary";
      } catch {
        throw new HttpError(503, "IMAGE_STORAGE_FAILED", "The generated image could not be saved. Try again.");
      }
    },

    async read(id, storage, format) {
      try {
        if (storage === "local") return await readFile(localFile(id, format));
        if (!config.cloudinary) throw new Error("Cloudinary is not configured.");
        const url = cloudinary.utils.private_download_url(publicId(id), format, {
          type: "authenticated", expires_at: Math.floor(Date.now() / 1000) + 60,
        });
        const response = await fetch(url, { signal: AbortSignal.timeout(15000) });
        if (!response.ok) throw new Error("Image storage returned an error.");
        return Buffer.from(await response.arrayBuffer());
      } catch {
        throw new HttpError(503, "IMAGE_UNAVAILABLE", "The image could not be loaded from storage.");
      }
    },

    async remove(id, storage, format) {
      if (storage === "local") await rm(localFile(id, format), { force: true });
      else await cloudinary.uploader.destroy(publicId(id), { resource_type: "image", type: "authenticated" });
    },
  };
}
