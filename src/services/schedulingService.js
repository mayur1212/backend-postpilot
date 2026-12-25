import { DateTime, IANAZone } from "luxon";
import { HttpError } from "../utils/http.js";

export const maxRetries = 3;
export const leaseMillis = 5 * 60 * 1000;

function wallTime(date, time, timezone) {
  return DateTime.fromISO(`${date}T${time}`, { zone: timezone })
    .getPossibleOffsets().sort((a, b) => a.toMillis() - b.toMillis())[0];
}

export function validateStart(input, now = new Date()) {
  const { localDate, localTime, timezone, selectedWeekdays = [] } = input;
  if (!IANAZone.isValidZone(timezone)) {
    throw new HttpError(400, "INVALID_TIMEZONE", "Choose a valid IANA time zone.");
  }
  const start = wallTime(localDate, localTime, timezone);
  if (!start?.isValid || start.toFormat("yyyy-MM-dd'T'HH:mm") !== `${localDate}T${localTime}`) {
    throw new HttpError(400, "INVALID_LOCAL_TIME", "This local time does not exist. Choose a different time.");
  }
  if (start.toMillis() <= now.getTime()) {
    throw new HttpError(400, "PAST_SCHEDULE", "Choose a date and time in the future.");
  }
  if (selectedWeekdays.length && !selectedWeekdays.includes(start.weekday)) {
    throw new HttpError(400, "INVALID_WEEKDAY", "The first date must be one of the selected weekdays.");
  }
  return start.toJSDate();
}

export function nextOccurrence(schedule, after) {
  const { frequency, timezone, custom_interval: interval, selected_weekdays: weekdays } = schedule;
  if (frequency === "once") return null;

  const anchor = DateTime.fromISO(schedule.date_text, { zone: "UTC" });
  const localAfterDate = DateTime.fromISO(DateTime.fromJSDate(after, { zone: timezone }).toISODate(), { zone: "UTC" });
  const atTime = (day) => wallTime(day.toISODate(), schedule.time_text, timezone);
  if (frequency === "custom" && weekdays.length) {
    const firstWeek = anchor.startOf("week");
    const weeksSince = Math.max(0, Math.floor(localAfterDate.startOf("week").diff(firstWeek, "weeks").weeks));
    const currentWeek = firstWeek.plus({ weeks: Math.floor(weeksSince / interval) * interval });
    for (const weekday of weekdays) {
      const day = currentWeek.plus({ days: weekday - 1 });
      const candidate = atTime(day);
      if (day >= anchor && candidate.toMillis() > after.getTime()) return candidate.toJSDate();
    }
    return atTime(currentWeek.plus({ weeks: interval, days: weekdays[0] - 1 })).toJSDate();
  }

  const period = { daily: 1, weekly: 7, custom: interval }[frequency];
  const daysSince = Math.max(0, Math.floor(localAfterDate.diff(anchor, "days").days));
  const day = anchor.plus({ days: Math.floor(daysSince / period) * period });
  const candidate = atTime(day);
  return (candidate.toMillis() > after.getTime() ? candidate : atTime(day.plus({ days: period }))).toJSDate();
}

export async function cancelPendingJobs(client, scheduleId) {
  await client.query(`
    UPDATE publication_jobs SET status='cancelled', lease_id=NULL, locked_at=NULL
    WHERE schedule_id=$1 AND status IN ('pending', 'processing', 'retry', 'failed')
  `, [scheduleId]);
}
