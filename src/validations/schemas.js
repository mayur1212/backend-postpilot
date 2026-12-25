import { z } from "zod";

const required = (label, max) => z.string().trim().min(1, `${label} is required.`).max(max);
const tags = (max = 16) => z.array(required("Tag", 80)).max(max);
export const uuid = z.uuid();
export const idParams = z.object({ id: uuid });
export const email = z.email().trim().max(254).toLowerCase();
const fullName = required("Full name", 100);
const passwordBytes = (value) => Buffer.byteLength(value, "utf8") <= 72;
const password = z.string().min(8, "Use at least 8 characters.").refine(passwordBytes, "Password is too long.");
const currentPassword = z.string().min(1).refine(passwordBytes, "Password is too long.");
export const registerInput = z.object({ fullName, email, password });
export const loginInput = z.object({ email, password: currentPassword });
export const userInput = z.object({ fullName, email, currentPassword: currentPassword.optional() });

export const businessInput = z.object({
  businessName: required("Business name", 120),
  category: z.enum([
    "Restaurant", "Gym and Fitness", "Cafe", "Real Estate", "Education", "Healthcare",
    "Clothing and Fashion", "Beauty Salon", "IT Services", "Travel and Tourism", "E-commerce", "Bakery", "Other",
  ]),
  description: required("Business description", 1800),
  services: tags().default([]),
  location: required("Location", 140),
  keywords: tags().default([]),
});

const contentCategories = [
  "Educational", "Promotional", "Informational", "Motivational", "Product Announcement",
  "Festival Offer", "Business Update",
];
const writingStyles = ["Professional", "Friendly", "Casual", "Creative", "Persuasive", "Formal"];

export const contentInput = z.object({
  topic: required("Topic", 240),
  contentCategory: z.enum(contentCategories),
  writingStyle: z.enum(writingStyles),
  additionalInstructions: z.string().trim().max(1400).default(""),
});

export const contentOutput = z.object({
  title: required("Title", 180),
  description: required("Description", 3500),
  callToAction: required("Call to action", 300),
  hashtags: tags(),
  imagePrompt: required("Image prompt", 1800),
});

export const regenerateContentInput = contentInput.extend({
  previous: contentOutput.pick({ title: true, description: true, callToAction: true }).optional(),
});

export const imageInput = z.object({
  imagePrompt: required("Image prompt", 1800),
  title: z.string().trim().max(180).default(""),
  description: z.string().trim().max(3500).default(""),
});

const postFields = contentInput.extend({
  ...contentOutput.shape,
  imagePrompt: z.string().trim().max(1800).default(""),
  imageId: uuid.nullable().default(null),
});
export const createPostInput = postFields.extend({ clientRequestId: uuid.optional() });
export const updatePostInput = postFields;

export const pagination = z.object({
  page: z.coerce.number().int().min(1).max(10000).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
});
export const postQuery = pagination.extend({
  status: z.enum(["draft", "scheduled", "published", "failed"]).optional(),
  search: z.string().trim().max(180).optional(),
});

const weekdays = z.array(z.number().int().min(1).max(7)).max(7)
  .transform((values) => [...new Set(values)].sort((a, b) => a - b));
const localTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Enter a time in HH:MM format.");
const scheduleFields = {
  localDate: z.iso.date(),
  localTime,
  timezone: required("Time zone", 80),
};

export const scheduleInput = z.discriminatedUnion("frequency", [
  z.object({ ...scheduleFields, frequency: z.enum(["once", "daily", "weekly"]) }),
  z.object({ ...scheduleFields, frequency: z.literal("custom"),
    customInterval: z.number().int().min(1).max(52), selectedWeekdays: weekdays.default([]) }),
]);
export const createScheduleInput = z.object({ postId: uuid }).and(scheduleInput);
export const calendarQuery = z.object({
  from: z.iso.datetime({ offset: true }),
  to: z.iso.datetime({ offset: true }),
});
