import { HttpError, notFound, send } from "../utils/http.js";
import { businessRecord } from "../utils/records.js";

export async function findBusiness(db, userId) {
  const { rows: [business] } = await db.query("SELECT * FROM business_profiles WHERE user_id=$1", [userId]);
  return business;
}

export async function requireBusiness(db, userId) {
  const business = await findBusiness(db, userId);
  if (!business) throw new HttpError(409, "BUSINESS_REQUIRED", "Set up your business profile first.");
  return business;
}

function businessValues(userId, { businessName, category, description, services, location, keywords }) {
  return [userId, businessName, category, description, services, location, keywords];
}

export async function getBusiness(req, res) {
  const business = await findBusiness(req.app.locals.db, req.auth.user.id);
  return send(res, business ? businessRecord(business) : null);
}

export async function createBusiness(req, res) {
  const { rows: [business] } = await req.app.locals.db.query(`
    INSERT INTO business_profiles(user_id,business_name,category,description,services,location,keywords)
    VALUES ($1,$2,$3,$4,$5,$6,$7)
    ON CONFLICT (user_id) DO NOTHING RETURNING *
  `, businessValues(req.auth.user.id, req.input.body));
  if (!business) throw new HttpError(409, "BUSINESS_EXISTS", "This account already has a business profile.");
  return send(res, businessRecord(business), 201);
}

export async function updateBusiness(req, res) {
  const { rows: [business] } = await req.app.locals.db.query(`
    UPDATE business_profiles SET business_name=$2, category=$3, description=$4, services=$5,
      location=$6, keywords=$7, updated_at=now() WHERE user_id=$1 RETURNING *
  `, businessValues(req.auth.user.id, req.input.body));
  if (!business) throw notFound("Business profile not found.");
  return send(res, businessRecord(business));
}
