import { HttpError } from "../utils/http.js";
import { contentContext, contentInstructions, contentSchema, imageInstructions, parseContent } from "./aiPrompts.js";

function responseError(status, errors) {
  if (status === 401 || status === 403 || errors?.some?.(({ code }) => code === 10000)) {
    return new HttpError(503, "AI_CLOUDFLARE_AUTH", "Cloudflare rejected the credentials. Check the account ID and a Workers AI API token.");
  }
  if (status === 404 || status === 410 || errors?.some?.(({ code }) => code === 5028)) {
    return new HttpError(503, "AI_MODEL_UNAVAILABLE", "The configured Cloudflare model is unavailable. Select a model listed in the Workers AI catalog.");
  }
  if (status === 429) return new HttpError(429, "AI_RATE_LIMIT", "The Cloudflare Workers AI usage limit was reached. Check your account limits.");
  if (status === 408 || status === 504) return new HttpError(504, "AI_TIMEOUT", "Cloudflare AI generation took too long. Try again.");
  if (status === 400 || status === 422) {
    return new HttpError(422, "AI_REQUEST_REJECTED", "Cloudflare could not generate usable output for this request. Try revising the prompt.");
  }
  return new HttpError(502, "AI_PROVIDER_ERROR", "Cloudflare AI could not complete the request. Try again.");
}

export function createCloudflareAI(config, fetcher = fetch) {
  const { accountId, apiToken, textModel, imageModel } = config.cloudflareAI;

  async function run(model, input, timeout) {
    if (!accountId || !apiToken) {
      throw new HttpError(503, "AI_NOT_CONFIGURED", "Set the Cloudflare account ID and Workers AI API token on the backend.");
    }
    if (!/^[a-f\d]{32}$/i.test(accountId) || !/^@[\w-]+\/[\w.-]+\/[\w.-]+$/.test(model)) {
      throw new HttpError(503, "AI_CONFIGURATION_ERROR", "Check the Cloudflare account ID and model name in the backend settings.");
    }
    const url = new URL(`/client/v4/accounts/${accountId}/ai/run/${model}`, "https://api.cloudflare.com");
    try {
      const response = await fetcher(url, {
        method: "POST",
        headers: { Authorization: `Bearer ${apiToken}`, "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(input),
        redirect: "error",
        signal: AbortSignal.timeout(timeout),
      });
      const json = response.headers.get("content-type")?.includes("application/json") ? await response.json() : null;
      if (!response.ok || json?.success !== true) throw responseError(response.status, json?.errors);
      return json.result;
    } catch (error) {
      if (error instanceof HttpError) throw error;
      if (error.name === "TimeoutError" || error.name === "AbortError") throw responseError(504);
      throw responseError(502);
    }
  }

  return {
    async content(business, input, regenerate) {
      const result = await run(textModel, {
        messages: [
          { role: "system", content: contentInstructions(regenerate) },
          { role: "user", content: contentContext(business, input) },
        ],
        max_tokens: 1600,
        response_format: { type: "json_schema", json_schema: contentSchema },
      }, 30000);
      return parseContent(result?.response);
    },

    async image(business, input, regenerate) {
      const result = await run(imageModel, { prompt: imageInstructions(business, input, regenerate).slice(0, 2048) }, 180000);
      if (typeof result?.image !== "string") {
        throw new HttpError(502, "AI_INVALID_IMAGE", "Cloudflare AI returned an unusable image. Try again.");
      }
      return Buffer.from(result.image, "base64");
    },
  };
}
