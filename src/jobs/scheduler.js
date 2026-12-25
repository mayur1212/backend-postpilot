import cron from "node-cron";
import { transaction } from "../config/db.js";
import { leaseMillis, maxRetries, nextOccurrence } from "../services/schedulingService.js";
import { publicationFailure, publishToFeed } from "../services/publishingService.js";
import { logActivity, scheduleFields } from "../utils/records.js";

async function enqueueDue(db, now) {
  await db.query(`
    WITH due AS (
      SELECT s.id, s.post_id, s.next_run_at
      FROM schedules s JOIN posts p ON p.id=s.post_id
      WHERE s.is_active AND s.next_run_at <= $1 AND p.status='scheduled'
        AND NOT EXISTS (
          SELECT 1 FROM publication_jobs j WHERE j.schedule_id=s.id AND j.scheduled_occurrence=s.next_run_at
        )
      ORDER BY s.next_run_at,s.id LIMIT 30 FOR NO KEY UPDATE OF p SKIP LOCKED
    )
    INSERT INTO publication_jobs(post_id,schedule_id,scheduled_occurrence,idempotency_key,next_retry_at)
    SELECT post_id,id,next_run_at,id::text || ':' || extract(epoch FROM next_run_at)::text,$1 FROM due
    ON CONFLICT (schedule_id,scheduled_occurrence) DO NOTHING
  `, [now]);
}

async function claim(db, now) {
  const { rows } = await db.query(`
    WITH eligible AS (
      SELECT id FROM publication_jobs
      WHERE (status IN ('pending','retry') AND next_retry_at <= $1)
         OR (status='processing' AND locked_at <= $2)
      ORDER BY next_retry_at,id LIMIT 12 FOR UPDATE SKIP LOCKED
    )
    UPDATE publication_jobs j SET status='processing', locked_at=$1, lease_id=gen_random_uuid(),
      attempt_count=attempt_count+1
    FROM eligible WHERE j.id=eligible.id RETURNING j.*
  `, [now, new Date(now.getTime() - leaseMillis)]);
  return rows;
}

async function lockWork(client, claim) {
  const { rows: [post] } = await client.query("SELECT * FROM posts WHERE id=$1 FOR NO KEY UPDATE", [claim.post_id]);
  if (!post) return null;
  const { rows: [schedule] } = await client.query(`
    SELECT ${scheduleFields} FROM schedules s WHERE s.id=$1 FOR UPDATE
  `, [claim.schedule_id]);
  if (!schedule?.is_active) return null;
  const { rows: [job] } = await client.query(`
    SELECT j.* FROM publication_jobs j JOIN schedules s ON s.id=j.schedule_id
    WHERE j.id=$1 AND j.status='processing' AND j.lease_id=$2
      AND j.scheduled_occurrence=s.next_run_at FOR UPDATE OF j
  `, [claim.id, claim.lease_id]);
  if (!job) return null;
  return { post, schedule, job };
}

async function finish(client, { post, schedule, job }, now) {
  const nextRun = nextOccurrence(schedule, new Date(Math.max(now.getTime(), job.scheduled_occurrence.getTime())));
  await client.query(`
    UPDATE publication_jobs SET status='published', published_at=$2, lease_id=NULL, locked_at=NULL, last_error=NULL
    WHERE id=$1
  `, [job.id, now]);
  await client.query(`
    UPDATE schedules SET next_run_at=$2, is_active=($2::timestamptz IS NOT NULL), updated_at=now() WHERE id=$1
  `, [schedule.id, nextRun]);
  await client.query("UPDATE posts SET status=$2, updated_at=now() WHERE id=$1",
    [post.id, nextRun ? "scheduled" : "published"]);
  await logActivity(client, { userId: post.user_id, postId: post.id, status: "published",
    action: "published", message: `Published “${post.title}” to the internal feed (attempt ${job.attempt_count}).` });
}

async function fail(client, claim, error, now) {
  const locked = await lockWork(client, claim);
  if (!locked) return;
  const { post, job } = locked;
  const { retryable, message } = publicationFailure(error);
  const retry = retryable && job.retry_count < maxRetries;
  const next = retry ? new Date(now.getTime() + 60000 * 2 ** job.retry_count) : now;
  await client.query(`
    UPDATE publication_jobs SET status=$2, retry_count=$3, next_retry_at=$4, last_error=$5,
      lease_id=NULL, locked_at=NULL WHERE id=$1
  `, [job.id, retry ? "retry" : "failed", job.retry_count + Number(retry), next, message]);
  if (!retry) await client.query("UPDATE posts SET status='failed', updated_at=now() WHERE id=$1", [post.id]);
  await logActivity(client, {
    userId: post.user_id, postId: post.id, status: retry ? "scheduled" : "failed",
    action: retry ? "retry_scheduled" : "publication_failed",
    message: `Attempt ${job.attempt_count} for “${post.title}” failed. ${message}${retry ? " An automatic retry is queued." : ""}`,
  });
}

export function createScheduler({ db, publish = publishToFeed, clock = () => new Date(), logger = console }) {
  async function processJob(claimed) {
    try {
      await transaction(db, async (client) => {
        const work = await lockWork(client, claimed);
        if (!work) return;
        const publishedAt = clock();
        await publish(client, { ...work, publishedAt });
        await finish(client, work, publishedAt);
      });
    } catch (error) {
      logger.error("Publication attempt failed", claimed.id, error.code || error.name);
      try {
        await transaction(db, (client) => fail(client, claimed, error, clock()));
      } catch (recordError) {
        logger.error("Publication attempt could not be recorded", claimed.id, recordError.code || recordError.name);
      }
    }
  }

  async function tick() {
    await enqueueDue(db, clock());
    const jobs = await claim(db, clock());
    await Promise.all(jobs.map(processJob));
    return jobs.length;
  }

  return { tick };
}

export function startScheduler(scheduler) {
  let running;
  const run = () => {
    running ??= scheduler.tick()
      .catch((error) => console.error("Scheduler tick failed", error.code || error.name))
      .finally(() => { running = undefined; });
    return running;
  };
  const task = cron.schedule("* * * * *", run, { noOverlap: true });
  void run();
  return async () => {
    await task.destroy();
    await running;
  };
}
