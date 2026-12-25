export class HttpError extends Error {
  constructor(status, code, message, fields) {
    super(message);
    this.status = status;
    this.code = code;
    this.fields = fields;
  }
}

export function notFound(message) {
  return new HttpError(404, "NOT_FOUND", message);
}

export function send(res, data, status = 200) {
  return res.status(status).json({ data });
}

export function pageResult(items, total, { page, pageSize }) {
  return { items, total: Number(total), page, pageSize };
}
