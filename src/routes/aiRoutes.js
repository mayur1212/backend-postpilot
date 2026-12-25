import { Router } from "express";
import { generateContent, generateImage, getImage } from "../controllers/aiController.js";
import { validate } from "../middleware/validationMiddleware.js";
import { contentInput, idParams, imageInput, regenerateContentInput } from "../validations/schemas.js";

export const aiRoutes = Router();
aiRoutes.post("/generate-content", validate(contentInput), generateContent());
aiRoutes.post("/regenerate-content", validate(regenerateContentInput), generateContent(true));
aiRoutes.post("/generate-image", validate(imageInput), generateImage());
aiRoutes.post("/regenerate-image", validate(imageInput), generateImage(true));

export const mediaRoutes = Router();
mediaRoutes.get("/:id", validate(idParams, "params"), getImage);
