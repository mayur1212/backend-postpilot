import { HttpError } from "../utils/http.js";

export function validate(schema, source = "body") {
  return (req, _res, next) => {
    const parsed = schema.safeParse(req[source]);
    if (!parsed.success) {
      const fields = Object.fromEntries(parsed.error.issues.map(({ path, message }) => [
        path.join(".") || source, message,
      ]));
      throw new HttpError(400, "VALIDATION_ERROR", "Check the highlighted information.", fields);
    }
    req.input ??= {};
    req.input[source] = parsed.data;
    next();
  };
}
