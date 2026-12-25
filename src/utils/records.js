export function userRecord(row) {
  return { id: row.id, fullName: row.full_name, email: row.email, createdAt: row.created_at };
}

export function businessRecord(row) {
  return {
    id: row.id, businessName: row.business_name, category: row.category, description: row.description,
    services: row.services, location: row.location, keywords: row.keywords,
  };
}

export function mediaPath(id) {
  return id ? `/api/media/${id}` : null;
}

export function postRecord(row) {
  return {
    id: row.id, businessId: row.business_id, topic: row.topic,
    contentCategory: row.content_category, writingStyle: row.writing_style,
    additionalInstructions: row.additional_instructions, title: row.title, description: row.description,
    callToAction: row.call_to_action, hashtags: row.hashtags, imagePrompt: row.image_prompt,
    imageId: row.image_id, imageUrl: mediaPath(row.image_id), status: row.status,
    scheduleId: row.schedule_id ?? null, nextRunAt: row.next_run_at ?? null,
    scheduleTimezone: row.schedule_timezone ?? null, createdAt: row.created_at, updatedAt: row.updated_at,
  };
}

export const scheduleFields = "s.*, s.local_date::text AS date_text, to_char(s.local_time, 'HH24:MI') AS time_text";
export const scheduleDetails = `${scheduleFields}, p.title, p.status AS post_status`;

export function scheduleRecord(row) {
  return {
    id: row.id, postId: row.post_id, title: row.title, postStatus: row.post_status,
    scheduledAt: row.scheduled_at, localDate: row.date_text, localTime: row.time_text,
    frequency: row.frequency, timezone: row.timezone, customInterval: row.custom_interval,
    selectedWeekdays: row.selected_weekdays, nextRunAt: row.next_run_at,
    isActive: row.is_active, updatedAt: row.updated_at,
  };
}

export async function logActivity(db, { userId, postId = null, action, status, message }) {
  await db.query(`
    INSERT INTO activity_logs(user_id, post_id, action, status, message)
    VALUES ($1, $2, $3, $4, $5)
  `, [userId, postId, action, status, message]);
}
