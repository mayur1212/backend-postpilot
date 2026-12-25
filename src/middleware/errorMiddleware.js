import { HttpError, notFound } from "../utils/http.js";

export function unknownRoute(_req, _res, next) {
  next(notFound("This endpoint does not exist."));
}

export function handleError(error, _req, res, next) {
  if (res.headersSent) return next(error);
  if (error instanceof HttpError) {
    return res.status(error.status).json({ error: { code: error.code, message: error.message, fields: error.fields } });
  }
  if (error.type === "entity.parse.failed" || error.type === "entity.too.large") {
    const status = error.type === "entity.too.large" ? 413 : 400;
    return res.status(status).json({ error: { code: "INVALID_BODY", message: "Send a valid JSON request within the size limit." } });
  }
  console.error("Unhandled API error", error.code || error.name);
  const unavailable = /^(08|53|57P0)|^ECONN|^ETIMEDOUT|^ENOTFOUND/.test(error.code || "") ||
    error.message === "timeout exceeded when trying to connect";
  return res.status(unavailable ? 503 : 500).json({ error: {
    code: unavailable ? "DATABASE_UNAVAILABLE" : "INTERNAL_ERROR",
    message: unavailable ? "The database is temporarily unavailable. Try again." : "Something went wrong. Try again.",
  } });
}
