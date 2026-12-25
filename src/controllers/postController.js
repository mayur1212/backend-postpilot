import { transaction } from "../config/db.js";
import { requireBusiness } from "./businessController.js";
import { HttpError, notFound, pageResult, send } from "../utils/http.js";
import { logActivity, postRecord } from "../utils/records.js";

const postDetails = "p.*, s.id AS schedule_id, s.next_run_at, s.timezone AS schedule_timezone";
const scheduleJoin = "LEFT JOIN schedules s ON s.post_id=p.id AND s.is_active";

export async function lockPost(client, id, userId) {
  const { rows: [post] } = await client.query(`
    SELECT * FROM posts WHERE id=$1 AND user_id=$2 FOR NO KEY UPDATE
  `, [id, userId]);
  if (!post) throw notFound("Post not found.");
  return post;
}

async function findPost(db, id, userId) {
  const { rows: [post] } = await db.query(`
    SELECT ${postDetails} FROM posts p ${scheduleJoin} WHERE p.id=$1 AND p.user_id=$2
  `, [id, userId]);
  if (!post) throw notFound("Post not found.");
  return postRecord(post);
}

async function requireImageOwner(db, imageId, userId) {
  if (!imageId) return;
  const { rowCount } = await db.query("SELECT 1 FROM generated_images WHERE id=$1 AND user_id=$2", [imageId, userId]);
  if (!rowCount) throw new HttpError(400, "INVALID_IMAGE", "Select an image you generated in this account.");
}

function postValues(input) {
  return [
    input.topic, input.contentCategory, input.writingStyle, input.additionalInstructions, input.title,
    input.description, input.callToAction, input.hashtags, input.imagePrompt, input.imageId,
  ];
}

export async function createPost(req, res) {
  const { db } = req.app.locals;
  const userId = req.auth.user.id;
  const input = req.input.body;
  const { post, created } = await transaction(db, async (client) => {
    const business = await requireBusiness(client, userId);
    await requireImageOwner(client, input.imageId, userId);
    const { rows: [created] } = await client.query(`
      INSERT INTO posts(user_id,business_id,client_request_id,topic,content_category,writing_style,
        additional_instructions,title,description,call_to_action,hashtags,image_prompt,image_id)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
      ON CONFLICT (user_id,client_request_id) DO NOTHING RETURNING *
    `, [userId, business.id, input.clientRequestId ?? null, ...postValues(input)]);
    if (created) {
      await logActivity(client, { userId, postId: created.id, action: "draft_saved",
        status: "draft", message: `Saved “${created.title}” as a draft.` });
      return { post: postRecord(created), created: true };
    }
    const { rows: [existing] } = await client.query(
      "SELECT id FROM posts WHERE user_id=$1 AND client_request_id=$2", [userId, input.clientRequestId],
    );
    if (!existing) throw new HttpError(409, "POST_CHANGED", "The post was removed. Open a new draft and try again.");
    return { post: await findPost(client, existing.id, userId), created: false };
  });
  return send(res, post, created ? 201 : 200);
}

export async function listPosts(req, res) {
  const { db } = req.app.locals;
  const { page, pageSize, status, search } = req.input.query;
  const params = [req.auth.user.id, status ?? null, search || ""];
  const matches = `p.user_id=$1 AND ($2::text IS NULL OR p.status=$2)
    AND ($3='' OR strpos(lower(p.title || ' ' || p.description || ' ' || p.topic), lower($3))>0)`;
  const [list, count] = await Promise.all([
    db.query(`SELECT ${postDetails} FROM posts p ${scheduleJoin} WHERE ${matches}
      ORDER BY p.updated_at DESC, p.id DESC LIMIT $4 OFFSET $5`,
    [...params, pageSize, (page - 1) * pageSize]),
    db.query(`SELECT count(*) AS total FROM posts p WHERE ${matches}`, params),
  ]);
  return send(res, pageResult(list.rows.map(postRecord), count.rows[0].total, { page, pageSize }));
}

export async function getPost(req, res) {
  return send(res, await findPost(req.app.locals.db, req.input.params.id, req.auth.user.id));
}

export async function updatePost(req, res) {
  const { db } = req.app.locals;
  const { id } = req.input.params;
  const input = req.input.body;
  const userId = req.auth.user.id;
  const post = await transaction(db, async (client) => {
    await lockPost(client, id, userId);
    await requireImageOwner(client, input.imageId, userId);
    await client.query(`
      UPDATE posts SET topic=$2, content_category=$3, writing_style=$4, additional_instructions=$5,
        title=$6, description=$7, call_to_action=$8, hashtags=$9, image_prompt=$10, image_id=$11,
        updated_at=now() WHERE id=$1
    `, [id, ...postValues(input)]);
    const updated = await findPost(client, id, userId);
    await logActivity(client, { userId, postId: id, status: updated.status, action: "post_edited",
      message: `Updated “${updated.title}”.` });
    return updated;
  });
  return send(res, post);
}

export async function deletePost(req, res) {
  const { db } = req.app.locals;
  const userId = req.auth.user.id;
  const { id } = req.input.params;
  await transaction(db, async (client) => {
    const post = await lockPost(client, id, userId);
    await client.query("DELETE FROM posts WHERE id=$1", [id]);
    await logActivity(client, { userId, status: post.status, action: "post_deleted", message: `Deleted “${post.title}”.` });
  });
  return res.status(204).end();
}
