import bcrypt from "bcryptjs";
import { emailInUse } from "../services/authService.js";
import { userRecord } from "../utils/records.js";
import { HttpError, send } from "../utils/http.js";

export async function updateUser(req, res) {
  const { db } = req.app.locals;
  const user = req.auth.user;
  const { fullName, email, currentPassword } = req.input.body;
  if (email !== user.email && !(currentPassword && await bcrypt.compare(currentPassword, user.password_hash))) {
    throw new HttpError(400, "CURRENT_PASSWORD_REQUIRED", "Enter your current password to change your email.");
  }
  try {
    const { rows: [updated] } = await db.query(`
      UPDATE users SET full_name=$1, email=$2, updated_at=now() WHERE id=$3 RETURNING *
    `, [fullName, email, user.id]);
    return send(res, userRecord(updated));
  } catch (error) {
    if (error.code === "23505") throw emailInUse();
    throw error;
  }
}
