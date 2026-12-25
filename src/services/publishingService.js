import { mediaPath } from "../utils/records.js";

export class PublicationError extends Error {
  constructor(message, retryable) {
    super(message);
    this.retryable = retryable;
  }
}

export function publicationFailure(error) {
  if (error instanceof PublicationError) return { message: error.message, retryable: error.retryable };
  const retryable = /^(08|40|53|55P03|57014|57P0|ECONN|ETIMEDOUT)/.test(error.code || "") ||
    error.message === "timeout exceeded when trying to connect";
  return {
    retryable,
    message: retryable ? "The publishing service was temporarily unavailable." : "The post could not be published.",
  };
}

export async function publishToFeed(client, { post, job, publishedAt }) {
  const { rows: [business] } = await client.query("SELECT business_name FROM business_profiles WHERE id=$1", [post.business_id]);
  const content = {
    businessName: business.business_name,
    title: post.title, description: post.description, callToAction: post.call_to_action,
    hashtags: post.hashtags, imageUrl: mediaPath(post.image_id),
  };
  await client.query(`
    INSERT INTO published_posts(job_id,post_id,user_id,idempotency_key,scheduled_occurrence,content,published_at)
    VALUES ($1,$2,$3,$4,$5,$6,$7)
    ON CONFLICT (post_id,scheduled_occurrence) DO NOTHING
  `, [job.id, post.id, post.user_id, job.idempotency_key, job.scheduled_occurrence, content, publishedAt]);
}
