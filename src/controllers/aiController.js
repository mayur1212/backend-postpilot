import { randomUUID } from "node:crypto";
import { requireBusiness } from "./businessController.js";
import { mediaPath } from "../utils/records.js";
import { imageFormat } from "../utils/images.js";
import { notFound, send } from "../utils/http.js";

export function generateContent(regenerate = false) {
  return async (req, res) => {
    const { db, ai } = req.app.locals;
    const business = await requireBusiness(db, req.auth.user.id);
    return send(res, await ai.content(business, req.input.body, regenerate));
  };
}

export function generateImage(regenerate = false) {
  return async (req, res) => {
    const { db, ai, storage, imageJobs } = req.app.locals;
    const userId = req.auth.user.id;
    const business = await requireBusiness(db, userId);
    if (imageJobs) return send(res, await imageJobs.start(userId, req.input.body, regenerate), 202);
    const bytes = await ai.image(business, req.input.body, regenerate);
    const format = imageFormat(bytes);
    const imageId = randomUUID();
    const type = await storage.write(imageId, bytes, format);
    try {
      await db.query("INSERT INTO generated_images(id,user_id,storage,format) VALUES ($1,$2,$3,$4)", [imageId, userId, type, format]);
    } catch (error) {
      // A lost database acknowledgment may follow a committed insert. Keep the file if ownership cannot be checked.
      try {
        const result = await db.query("SELECT 1 FROM generated_images WHERE id=$1", [imageId]);
        if (!result.rowCount) await storage.remove(imageId, type, format);
      } catch (cleanupError) {
        console.error("Image write cleanup could not finish", imageId, cleanupError.code || cleanupError.name);
      }
      throw error;
    }
    return send(res, { imageId, imageUrl: mediaPath(imageId) }, 201);
  };
}

export async function getImageJob(req, res) {
  const result = await req.app.locals.imageJobs.get(req.auth.user.id, req.input.params.id);
  return send(res, result);
}

export async function getImage(req, res) {
  const { db, storage } = req.app.locals;
  const { id } = req.input.params;
  const { rows: [image] } = await db.query("SELECT storage,format FROM generated_images WHERE id=$1 AND user_id=$2",
    [id, req.auth.user.id]);
  if (!image) throw notFound("Image not found.");
  res.set("Cross-Origin-Resource-Policy", "cross-origin").type(image.format);
  if (req.method === "HEAD") return res.end();
  return res.send(await storage.read(id, image.storage, image.format));
}
