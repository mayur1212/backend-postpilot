import { Router } from "express";
import { loginUser, logoutUser, me, registerUser } from "../controllers/authController.js";
import { requireAuth } from "../middleware/authMiddleware.js";
import { validate } from "../middleware/validationMiddleware.js";
import { loginInput, registerInput } from "../validations/schemas.js";

export function authRoutes(limit) {
  const router = Router();
  router.post("/register", limit, validate(registerInput), registerUser);
  router.post("/login", limit, validate(loginInput), loginUser);
  router.post("/logout", requireAuth, logoutUser);
  router.get("/me", requireAuth, me);
  return router;
}
