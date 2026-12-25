import assert from "node:assert/strict";
import { test } from "node:test";
import { nextOccurrence, validateStart } from "../src/services/schedulingService.js";
import { PublicationError, publicationFailure } from "../src/services/publishingService.js";

const at = (iso) => new Date(iso);
const reference = at("2025-01-01T00:00:00Z");
const base = { localDate: "2026-08-15", localTime: "09:00", timezone: "Asia/Kolkata", frequency: "once" };

test("validates future local times and converts Asia/Kolkata to UTC", () => {
  assert.equal(validateStart(base, reference).toISOString(), "2026-08-15T03:30:00.000Z");
  assert.throws(() => validateStart(base, at("2026-08-15T03:30:00Z")), { code: "PAST_SCHEDULE" });
  assert.throws(() => validateStart({ ...base, timezone: "Bad/Zone" }, reference), { code: "INVALID_TIMEZONE" });
  assert.throws(() => validateStart({ ...base, selectedWeekdays: [1, 3] }, reference), { code: "INVALID_WEEKDAY" });
});

test("rejects a first occurrence in a DST gap and chooses the earlier instant in an overlap", () => {
  const input = { ...base, timezone: "America/New_York" };
  assert.throws(() => validateStart({ ...input, localDate: "2026-03-08", localTime: "02:30" }, reference),
    { code: "INVALID_LOCAL_TIME" });
  assert.equal(validateStart({ ...input, localDate: "2026-11-01", localTime: "01:30" }, reference).toISOString(),
    "2026-11-01T05:30:00.000Z");
});

test("daily recurrence keeps the anchor time after the DST gap", () => {
  const row = { frequency: "daily", timezone: "America/New_York", date_text: "2026-03-07", time_text: "02:30" };
  const gap = nextOccurrence(row, at("2026-03-07T07:30:00Z"));
  assert.equal(gap.toISOString(), "2026-03-08T07:30:00.000Z");
  assert.equal(nextOccurrence(row, gap).toISOString(), "2026-03-09T06:30:00.000Z");
});

test("weekly, custom day and custom weekday schedules stay aligned to their calendar anchor", () => {
  const row = { frequency: "weekly", timezone: "Asia/Kolkata", date_text: "2026-01-05", time_text: "10:00",
    selected_weekdays: [] };
  assert.equal(nextOccurrence(row, at("2026-01-29T08:00:00Z")).toISOString(), "2026-02-02T04:30:00.000Z");
  const everyThirdDay = { ...row, frequency: "custom", custom_interval: 3 };
  assert.equal(nextOccurrence(everyThirdDay, at("2026-01-09T08:00:00Z")).toISOString(), "2026-01-11T04:30:00.000Z");
  const alternateWeeks = { ...row, frequency: "custom", custom_interval: 2, selected_weekdays: [1, 5] };
  assert.equal(nextOccurrence(alternateWeeks, at("2026-01-05T04:30:00Z")).toISOString(), "2026-01-09T04:30:00.000Z");
  assert.equal(nextOccurrence(alternateWeeks, at("2026-01-09T04:30:00Z")).toISOString(), "2026-01-19T04:30:00.000Z");
});

test("only transient publication errors are eligible for automatic retry", () => {
  assert.equal(publicationFailure({ code: "40001" }).retryable, true);
  assert.equal(publicationFailure({ code: "ECONNRESET" }).retryable, true);
  assert.equal(publicationFailure({ code: "23514" }).retryable, false);
  assert.deepEqual(publicationFailure(new PublicationError("Destination is disabled.", false)),
    { message: "Destination is disabled.", retryable: false });
});
