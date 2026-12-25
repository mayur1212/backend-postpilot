import { Router } from "express";
import { activity, publishedFeed, stats, upcoming } from "../controllers/dashboardController.js";
import { validate } from "../middleware/validationMiddleware.js";
import { pagination } from "../validations/schemas.js";

export const dashboardRoutes = Router();
dashboardRoutes.get("/stats", stats);
dashboardRoutes.get("/upcoming", upcoming);
dashboardRoutes.get("/activity", validate(pagination, "query"), activity);

export const feedRoutes = Router();
feedRoutes.get("/", validate(pagination, "query"), publishedFeed);
