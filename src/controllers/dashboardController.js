import { pageResult, send } from "../utils/http.js";
import { scheduleDetails, scheduleRecord } from "../utils/records.js";

export async function stats(req, res) {
  const { db } = req.app.locals;
  const userId = req.auth.user.id;
  const [counts, failures] = await Promise.all([
    db.query(`
      SELECT count(*)::int AS total,
        count(*) FILTER (WHERE status='draft')::int AS draft,
        count(*) FILTER (WHERE status='scheduled')::int AS scheduled,
        count(*) FILTER (WHERE status='published')::int AS published,
        count(*) FILTER (WHERE status='failed')::int AS failed,
        (SELECT count(*)::int FROM published_posts WHERE user_id=$1) AS "publicationCount"
      FROM posts WHERE user_id=$1
    `, [userId]),
    db.query(`
      SELECT s.id AS "scheduleId",p.id AS "postId",p.title,j.last_error AS "lastError",j.attempt_count AS attempts
      FROM posts p JOIN schedules s ON s.post_id=p.id AND s.is_active
      JOIN publication_jobs j ON j.schedule_id=s.id AND j.scheduled_occurrence=s.next_run_at
      WHERE p.user_id=$1 AND p.status='failed' AND j.status='failed'
      ORDER BY p.updated_at DESC,p.id DESC LIMIT 10
    `, [userId]),
  ]);
  return send(res, { ...counts.rows[0], failedJobs: failures.rows });
}

export async function upcoming(req, res) {
  const { rows } = await req.app.locals.db.query(`
    SELECT ${scheduleDetails} FROM schedules s JOIN posts p ON p.id=s.post_id
    WHERE s.user_id=$1 AND s.is_active AND p.status='scheduled'
    ORDER BY s.next_run_at,s.id LIMIT 10
  `, [req.auth.user.id]);
  return send(res, rows.map(scheduleRecord));
}

export async function activity(req, res) {
  const { db } = req.app.locals;
  const { page, pageSize } = req.input.query;
  const userId = req.auth.user.id;
  const [list, count] = await Promise.all([
    db.query(`
      SELECT id,post_id AS "postId",action,status,message,created_at AS "createdAt"
      FROM activity_logs WHERE user_id=$1 ORDER BY created_at DESC,id DESC LIMIT $2 OFFSET $3
    `, [userId, pageSize, (page - 1) * pageSize]),
    db.query("SELECT count(*) AS total FROM activity_logs WHERE user_id=$1", [userId]),
  ]);
  return send(res, pageResult(list.rows, count.rows[0].total, { page, pageSize }));
}

export async function publishedFeed(req, res) {
  const { db } = req.app.locals;
  const { page, pageSize } = req.input.query;
  const userId = req.auth.user.id;
  const [list, count] = await Promise.all([
    db.query(`
      SELECT id,post_id AS "postId",scheduled_occurrence AS "scheduledOccurrence",
        published_at AS "publishedAt",content
      FROM published_posts WHERE user_id=$1 ORDER BY published_at DESC,id DESC LIMIT $2 OFFSET $3
    `, [userId, pageSize, (page - 1) * pageSize]),
    db.query("SELECT count(*) AS total FROM published_posts WHERE user_id=$1", [userId]),
  ]);
  return send(res, pageResult(list.rows, count.rows[0].total, { page, pageSize }));
}
