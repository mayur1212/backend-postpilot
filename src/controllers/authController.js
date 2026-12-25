import { register, login, cookieOptions, sessionCookie, issueSession, sessionResponse, verifyWebOrigin } from "../services/authService.js";
import { transaction } from "../config/db.js";
import { userRecord } from "../utils/records.js";
import { send } from "../utils/http.js";

export async function registerUser(req, res) {
  const { db, config } = req.app.locals;
  const web = req.get("X-PostPilot-Client") === "web";
  if (web) verifyWebOrigin(req);
  const { user, token } = await transaction(db, async (client) => {
    const user = await register(client, req.input.body);
    const token = await issueSession(client, config, user.id);
    return { user, token };
  });
  return send(res, sessionResponse(config, user, token, web, res), 201);
}

export async function loginUser(req, res) {
  const { db, config } = req.app.locals;
  const web = req.get("X-PostPilot-Client") === "web";
  if (web) verifyWebOrigin(req);
  const user = await login(db, req.input.body);
  const token = await issueSession(db, config, user.id);
  return send(res, sessionResponse(config, user, token, web, res));
}

export function me(req, res) {
  return send(res, userRecord(req.auth.user));
}

export async function logoutUser(req, res) {
  const { db, config } = req.app.locals;
  await db.query("DELETE FROM sessions WHERE id=$1 AND user_id=$2", [req.auth.sessionId, req.auth.user.id]);
  res.clearCookie(sessionCookie, cookieOptions(config));
  return res.status(204).end();
}
