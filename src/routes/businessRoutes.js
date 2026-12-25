import { Router } from "express";
import { createBusiness, getBusiness, updateBusiness } from "../controllers/businessController.js";
import { validate } from "../middleware/validationMiddleware.js";
import { businessInput } from "../validations/schemas.js";

export const businessRoutes = Router();
businessRoutes.get("/", getBusiness);
businessRoutes.post("/", validate(businessInput), createBusiness);
businessRoutes.put("/", validate(businessInput), updateBusiness);
