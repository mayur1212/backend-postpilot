import { Router } from "express";
import { createPost, deletePost, getPost, listPosts, updatePost } from "../controllers/postController.js";
import { validate } from "../middleware/validationMiddleware.js";
import { createPostInput, idParams, postQuery, updatePostInput } from "../validations/schemas.js";

export const postRoutes = Router();
postRoutes.route("/").get(validate(postQuery, "query"), listPosts).post(validate(createPostInput), createPost);
postRoutes.route("/:id")
  .all(validate(idParams, "params"))
  .get(getPost)
  .put(validate(updatePostInput), updatePost)
  .delete(deletePost);
