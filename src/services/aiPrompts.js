import { HttpError } from "../utils/http.js";
import { businessRecord } from "../utils/records.js";
import { contentOutput } from "../validations/schemas.js";

export const contentSchema = {
  type: "object",
  additionalProperties: false,
  required: ["title", "description", "callToAction", "hashtags", "imagePrompt"],
  properties: {
    title: { type: "string" },
    description: { type: "string" },
    callToAction: { type: "string" },
    hashtags: { type: "array", items: { type: "string" } },
    imagePrompt: { type: "string" },
  },
};

export function contentInstructions(regenerate) {
  return [
    "Write one ready-to-use social media post for the provided business.",
    "Use the requested content category and style, with a concise title, body, and call to action.",
    "Include up to eight distinct hashtags and an image prompt describing a visual that fits the post.",
    "Do not fabricate prices, offers, credentials, or claims about the business.",
    regenerate ? "Produce a fresh alternative to any previous copy provided." : "",
  ].filter(Boolean).join(" ");
}

export function contentContext(business, input) {
  return JSON.stringify({ business: businessRecord(business), ...input });
}

export function parseContent(value) {
  try {
    const content = typeof value === "string"
      ? JSON.parse(value.trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/i, "$1"))
      : value;
    return contentOutput.parse(content);
  } catch {
    throw new HttpError(502, "AI_INVALID_RESPONSE", "The AI returned incomplete content. Try again.");
  }
}

export function imageInstructions(business, { imagePrompt, title, description }, regenerate) {
  return [
    "Create a single social media image. Avoid watermarks and keep any lettering minimal.",
    `Visual direction: ${imagePrompt}`,
    regenerate && "Create a fresh variation with a distinct composition.",
    `Business: ${business.business_name} (${business.category}).`,
    title && `Post title: ${title}`,
    description && `Post context: ${description}`,
  ].filter(Boolean).join("\n");
}
