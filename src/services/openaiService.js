import OpenAI from "openai";
import { HttpError } from "../utils/http.js";
import { contentContext, contentInstructions, contentSchema, imageInstructions, parseContent } from "./aiPrompts.js";

function providerError(error) {
  if (error instanceof HttpError) return error;
  if (error.status === 429 && error.code === "credit_balance_exhausted") {
    return new HttpError(429, "AI_CREDITS_EXHAUSTED", "The OpenAI project's API credit balance is exhausted. Check OpenAI billing.");
  }
  if (error.status === 429) return new HttpError(429, "AI_RATE_LIMIT", "The AI provider is busy or its usage limit was reached. Try again later.");
  if (error.status === 401 || error.status === 403 || error.status === 404) {
    return new HttpError(503, "AI_UNAVAILABLE", "AI generation is unavailable. Check the provider credentials and model access.");
  }
  if (error.name === "APIConnectionTimeoutError" || error.status === 408) {
    return new HttpError(504, "AI_TIMEOUT", "AI generation took too long. Try again.");
  }
  if (error.status === 400) {
    return new HttpError(422, "AI_REQUEST_REJECTED", "The AI provider could not accept this request. Revise your prompt or check the configured model.");
  }
  return new HttpError(502, "AI_PROVIDER_ERROR", "The AI provider could not complete the request. Try again.");
}

function requireClient(client) {
  if (!client) throw new HttpError(503, "AI_NOT_CONFIGURED", "AI generation requires an OpenAI API key on the backend.");
}

export function createAI(config, client = config.openAIKey
  ? new OpenAI({ apiKey: config.openAIKey, maxRetries: 0 })
  : null) {
  return {
    async content(business, input, regenerate) {
      requireClient(client);
      try {
        const response = await client.responses.create({
          model: config.textModel,
          store: false,
          instructions: contentInstructions(regenerate),
          input: contentContext(business, input),
          max_output_tokens: 1600,
          text: { format: { type: "json_schema", name: "postpilot_content", strict: true, schema: contentSchema } },
        }, { timeout: 30000 });
        if (response.status !== "completed" || !response.output_text) {
          throw new HttpError(422, "AI_INCOMPLETE", "The AI could not generate usable content. Try revised instructions.");
        }
        return parseContent(response.output_text);
      } catch (error) {
        throw providerError(error);
      }
    },

    async image(business, input, regenerate) {
      requireClient(client);
      try {
        const result = await client.images.generate({
          model: config.imageModel, size: "1024x1024", output_format: "png", quality: "medium",
          prompt: imageInstructions(business, input, regenerate), n: 1,
        }, { timeout: 180000 });
        return Buffer.from(result.data?.[0]?.b64_json || "", "base64");
      } catch (error) {
        throw providerError(error);
      }
    },
  };
}
