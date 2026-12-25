import { Router } from "express";
import { me } from "../controllers/authController.js";
import { updateUser } from "../controllers/userController.js";
import { validate } from "../middleware/validationMiddleware.js";
import { userInput } from "../validations/schemas.js";

export const userRoutes = Router();
userRoutes.get("/profile", me);
userRoutes.put("/profile", validate(userInput), updateUser);
