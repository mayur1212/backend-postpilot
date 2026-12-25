import { transaction } from "../config/db.js";
import { lockPost } from "./postController.js";
import { cancelPendingJobs, nextOccurrence, validateStart } from "../services/schedulingService.js";
import { HttpError, notFound, pageResult, send } from "../utils/http.js";
import { logActivity, scheduleDetails, scheduleRecord } from "../utils/records.js";

const scheduleQuery = `SELECT ${scheduleDetails} FROM schedules s JOIN posts p ON p.id=s.post_id`;

async function findSchedule(db, id, userId) {
  const { rows: [schedule] } = await db.query(`${scheduleQuery} WHERE s.id=$1 AND s.user_id=$2`, [id, userId]);
  if (!schedule) throw notFound("Schedule not found.");
  return schedule;
}

async function lockSchedule(client, id, userId) {
  const { rows: [lookup] } = await client.query("SELECT post_id FROM schedules WHERE id=$1 AND user_id=$2", [id, userId]);
  if (!lookup) throw notFound("Schedule not found.");
  await lockPost(client, lookup.post_id, userId);
  const schedule = await findSchedule(client, id, userId);
  if (!schedule.is_active) throw new HttpError(409, "SCHEDULE_INACTIVE", "This schedule has already ended.");
  return schedule;
}

function timingValues(input, runAt) {
  return [
    runAt, input.localDate, input.localTime, input.frequency, input.timezone,
    input.customInterval ?? null, input.selectedWeekdays ?? [],
  ];
}

function matchesSchedule(existing, input) {
  return existing.date_text === input.localDate && existing.time_text === input.localTime &&
    existing.frequency === input.frequency && existing.timezone === input.timezone &&
    existing.custom_interval === (input.customInterval ?? null) &&
    existing.selected_weekdays.join() === (input.selectedWeekdays ?? []).join();
}

async function recordScheduling(client, post, userId, action, verb) {
  await client.query("UPDATE posts SET status='scheduled', updated_at=now() WHERE id=$1", [post.id]);
  await logActivity(client, { userId, postId: post.id, action, status: "scheduled", message: `${verb} “${post.title}”.` });
}

export async function createSchedule(req, res) {
  const { db } = req.app.locals;
  const userId = req.auth.user.id;
  const input = req.input.body;
  const result = await transaction(db, async (client) => {
    const post = await lockPost(client, input.postId, userId);
    const { rows: [active] } = await client.query(`${scheduleQuery} WHERE s.post_id=$1 AND s.is_active`, [post.id]);
    if (active) {
      if (matchesSchedule(active, input)) return { schedule: active, created: false };
      throw new HttpError(409, "SCHEDULE_EXISTS", "This post already has an active schedule. Open it to make changes.");
    }
    const runAt = validateStart(input);
    const { rows: [created] } = await client.query(`
      INSERT INTO schedules(post_id,user_id,scheduled_at,local_date,local_time,frequency,timezone,
        custom_interval,selected_weekdays,next_run_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$3) RETURNING id
    `, [post.id, userId, ...timingValues(input, runAt)]);
    await recordScheduling(client, post, userId, "schedule_created", "Scheduled");
    return { schedule: await findSchedule(client, created.id, userId), created: true };
  });
  return send(res, scheduleRecord(result.schedule), result.created ? 201 : 200);
}

export async function updateSchedule(req, res) {
  const { db } = req.app.locals;
  const userId = req.auth.user.id;
  const { id } = req.input.params;
  const input = req.input.body;
  const updated = await transaction(db, async (client) => {
    const schedule = await lockSchedule(client, id, userId);
    if (matchesSchedule(schedule, input)) return schedule;
    const runAt = validateStart(input);
    await cancelPendingJobs(client, id);
    await client.query(`
      UPDATE schedules SET scheduled_at=$2, local_date=$3, local_time=$4, frequency=$5, timezone=$6,
        custom_interval=$7, selected_weekdays=$8, next_run_at=$2, updated_at=now() WHERE id=$1
    `, [id, ...timingValues(input, runAt)]);
    await recordScheduling(client, { id: schedule.post_id, title: schedule.title }, userId, "schedule_updated", "Rescheduled");
    return findSchedule(client, id, userId);
  });
  return send(res, scheduleRecord(updated));
}

export async function deleteSchedule(req, res) {
  const { db } = req.app.locals;
  const userId = req.auth.user.id;
  const { id } = req.input.params;
  await transaction(db, async (client) => {
    const schedule = await lockSchedule(client, id, userId);
    await cancelPendingJobs(client, id);
    await client.query("UPDATE schedules SET is_active=false, next_run_at=NULL, updated_at=now() WHERE id=$1", [id]);
    const result = await client.query("SELECT 1 FROM published_posts WHERE post_id=$1 LIMIT 1", [schedule.post_id]);
    const status = result.rowCount ? "published" : "draft";
    await client.query("UPDATE posts SET status=$2, updated_at=now() WHERE id=$1", [schedule.post_id, status]);
    await logActivity(client, { userId, postId: schedule.post_id, action: "schedule_cancelled", status,
      message: `Cancelled the schedule for “${schedule.title}”.` });
  });
  return res.status(204).end();
}

export async function retrySchedule(req, res) {
  const { db } = req.app.locals;
  const userId = req.auth.user.id;
  const { id } = req.input.params;
  const schedule = await transaction(db, async (client) => {
    const current = await lockSchedule(client, id, userId);
    const { rowCount } = await client.query(`
      UPDATE publication_jobs j SET status='retry', retry_count=0, next_retry_at=now(), last_error=NULL
      FROM schedules s WHERE s.id=$1 AND j.schedule_id=s.id
        AND j.scheduled_occurrence=s.next_run_at AND j.status='failed'
    `, [id]);
    if (!rowCount) throw new HttpError(409, "RETRY_UNAVAILABLE", "There is no failed publication to retry.");
    await recordScheduling(client, { id: current.post_id, title: current.title }, userId, "manual_retry", "Queued another attempt for");
    return findSchedule(client, id, userId);
  });
  return send(res, scheduleRecord(schedule), 202);
}

export async function getSchedule(req, res) {
  return send(res, scheduleRecord(await findSchedule(req.app.locals.db, req.input.params.id, req.auth.user.id)));
}

export async function listSchedules(req, res) {
  const { db } = req.app.locals;
  const { page, pageSize } = req.input.query;
  const userId = req.auth.user.id;
  const [list, count] = await Promise.all([
    db.query(`${scheduleQuery} WHERE s.user_id=$1 AND s.is_active
      ORDER BY s.next_run_at,s.id LIMIT $2 OFFSET $3`, [userId, pageSize, (page - 1) * pageSize]),
    db.query("SELECT count(*) AS total FROM schedules WHERE user_id=$1 AND is_active", [userId]),
  ]);
  return send(res, pageResult(list.rows.map(scheduleRecord), count.rows[0].total, { page, pageSize }));
}

export async function calendar(req, res) {
  const { db } = req.app.locals;
  const from = new Date(req.input.query.from);
  const to = new Date(req.input.query.to);
  if (to <= from || to - from > 45 * 86400000) {
    throw new HttpError(400, "INVALID_DATE_RANGE", "Choose a calendar range of up to 45 days.");
  }
  const { rows } = await db.query(`
    ${scheduleQuery} WHERE s.user_id=$1 AND s.is_active AND s.next_run_at < $3
      AND (s.next_run_at >= $2 OR (s.frequency <> 'once' AND p.status <> 'failed'))
    ORDER BY s.next_run_at,s.id
  `, [req.auth.user.id, from, to]);
  const occurrences = [];
  for (const schedule of rows) {
    let run = schedule.next_run_at;
    if (run < from) run = nextOccurrence(schedule, new Date(from.getTime() - 1));
    while (run && run < to) {
      occurrences.push({ ...scheduleRecord(schedule), occurrenceAt: run });
      run = schedule.post_status === "failed" ? null : nextOccurrence(schedule, run);
    }
  }
  occurrences.sort((a, b) => a.occurrenceAt - b.occurrenceAt);
  return send(res, occurrences);
}
