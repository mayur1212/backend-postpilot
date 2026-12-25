import jwt from "jsonwebtoken";
import { jwtOptions, sessionCookie, unauthorized, verifyWebOrigin } from "../services/authService.js";
import { uuid } from "../validations/schemas.js";

export async function requireAuth(req, _res, next) {
  const { db, config } = req.app.locals;
  const authorization = req.get("Authorization");
  const cookie = req.get("Cookie")?.split(";")
    .map((part) => part.trim()).find((part) => part.startsWith(`${sessionCookie}=`));
  const token = authorization ? /^Bearer ([^\s]+)$/i.exec(authorization)?.[1] : cookie?.slice(sessionCookie.length + 1);
  if (!token) throw unauthorized();

  let claims;
  try {
    claims = jwt.verify(token, config.jwtSecret, { ...jwtOptions, algorithms: ["HS256"] });
  } catch {
    throw unauthorized();
  }
  if (!uuid.safeParse(claims.sub).success || !uuid.safeParse(claims.jti).success) throw unauthorized();
  if (!authorization && !["GET", "HEAD", "OPTIONS"].includes(req.method)) verifyWebOrigin(req);

  const { rows: [user] } = await db.query(`
    SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id
    WHERE s.id=$1 AND s.user_id=$2 AND s.expires_at > now()
  `, [claims.jti, claims.sub]);
  if (!user) throw unauthorized();
  req.auth = { user, sessionId: claims.jti };
  next();
}
