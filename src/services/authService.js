import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { userRecord } from "../utils/records.js";
import { HttpError } from "../utils/http.js";

export const jwtOptions = { issuer: "postpilot-api", audience: "postpilot-app" };
export const sessionCookie = "postpilot_session";
const bcryptRounds = 12;
const dummyHash = bcrypt.hashSync("unused-login-verification-value", bcryptRounds);

export function unauthorized() {
  return new HttpError(401, "UNAUTHORIZED", "Sign in to continue.");
}

export function emailInUse() {
  return new HttpError(409, "EMAIL_IN_USE", "An account already uses that email.");
}

export async function register(db, { fullName, email, password }) {
  const hash = await bcrypt.hash(password, bcryptRounds);
  const { rows } = await db.query(`
    INSERT INTO users(full_name, email, password_hash) VALUES ($1,$2,$3)
    ON CONFLICT (email) DO NOTHING RETURNING *
  `, [fullName, email, hash]);
  if (!rows[0]) throw emailInUse();
  return rows[0];
}

export async function login(db, { email, password }) {
  const { rows: [user] } = await db.query("SELECT * FROM users WHERE email=$1", [email]);
  const valid = await bcrypt.compare(password, user?.password_hash || dummyHash);
  if (!user || !valid) throw new HttpError(401, "INVALID_LOGIN", "Email or password is incorrect.");
  return user;
}

export function cookieOptions(config) {
  return { httpOnly: true, secure: config.production, sameSite: config.sameSite, path: "/api" };
}

export function verifyWebOrigin(req) {
  if (!req.app.locals.config.origins.includes(req.get("Origin"))) {
    throw new HttpError(403, "ORIGIN_FORBIDDEN", "This web origin is not allowed.");
  }
}

export async function issueSession(db, config, userId) {
  await db.query("DELETE FROM sessions WHERE user_id=$1 AND expires_at <= now()", [userId]);
  const { rows: [session] } = await db.query(`
    INSERT INTO sessions(user_id, expires_at)
    VALUES ($1, now() + make_interval(secs => $2)) RETURNING id
  `, [userId, config.jwtTtl]);
  return jwt.sign({}, config.jwtSecret, {
    ...jwtOptions, algorithm: "HS256", subject: userId, jwtid: session.id, expiresIn: config.jwtTtl,
  });
}

export function sessionResponse(config, user, token, web, res) {
  if (web) {
    res.cookie(sessionCookie, token, { ...cookieOptions(config), maxAge: config.jwtTtl * 1000 });
  }
  return { user: userRecord(user), ...(web ? {} : { token }) };
}
