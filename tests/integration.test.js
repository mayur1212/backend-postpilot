import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import OpenAI from "openai";
import { createApp } from "../src/app.js";
import { createDatabase } from "../src/config/db.js";
import { loadConfig } from "../src/config/env.js";
import { migrate } from "../src/config/migrate.js";
import { createScheduler } from "../src/jobs/scheduler.js";
import { createCloudflareAI } from "../src/services/cloudflareAI.js";
import { createAI } from "../src/services/openaiService.js";
import { PublicationError, publishToFeed } from "../src/services/publishingService.js";

const connectionString = process.env.TEST_DATABASE_URL;
const origin = "http://localhost:8081";
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=", "base64");
const jpeg = await readFile(new URL("./fixtures/workers-ai.jpg", import.meta.url));
const business = {
  businessName: "Paper Garden", category: "Other", description: "Recycled stationery",
  services: ["Custom cards"], location: "Mumbai", keywords: ["FSC paper"],
};
const brief = {
  topic: "Reusable stationery", contentCategory: "Educational", writingStyle: "Casual", additionalInstructions: "Keep it short.",
};
const generatedContent = {
  title: "A new page", description: "Give recycled paper a second life.",
  callToAction: "Browse the collection", hashtags: ["#stationery"], imagePrompt: "An overhead photo of a paper notebook.",
};
const credentials = { fullName: "Ari Pilot", email: "ari@example.test", password: "a-valid-passphrase" };
const quiet = { error() {} };

function slot(at, extra = {}) {
  const [localDate, time] = at.toISOString().split("T");
  return { localDate, localTime: time.slice(0, 5), timezone: "UTC", frequency: "once", ...extra };
}

async function listen(server) {
  await new Promise((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${server.address().port}`;
}

function providerStub() {
  return createServer(async (req, res) => {
    try {
      let text = "";
      for await (const part of req) text += part;
      const input = JSON.parse(text);
      if (req.url === "/v1/responses") {
        const context = JSON.parse(input.input);
        assert.equal(context.business.businessName, business.businessName);
        assert.equal(input.store, false);
        assert.equal(input.text.format.strict, true);
        if (context.topic === "Rate limit") {
          res.writeHead(429, { "Content-Type": "application/json" });
          return res.end(JSON.stringify({ error: { message: "test limit" } }));
        }
        if (context.topic === "Credits exhausted") {
          res.writeHead(429, { "Content-Type": "application/json" });
          return res.end(JSON.stringify({ error: { code: "credit_balance_exhausted", type: "insufficient_quota" } }));
        }
        const content = context.topic === "Invalid response" ? { title: "Incomplete" } : {
          ...generatedContent, title: context.previous ? "Another new page" : generatedContent.title,
        };
        res.writeHead(200, { "Content-Type": "application/json" });
        return res.end(JSON.stringify({ object: "response", status: "completed", output: [
          { type: "message", role: "assistant", content: [{ type: "output_text", text: JSON.stringify(content), annotations: [] }] },
        ] }));
      }
      assert.equal(req.url, "/v1/images/generations");
      assert.match(input.prompt, /Paper Garden/);
      assert.equal(input.output_format, "png");
      res.writeHead(200, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ data: [{ b64_json: png.toString("base64") }] }));
    } catch {
      res.writeHead(500).end();
    }
  });
}

test("HTTP integration and publication worker against PostgreSQL", {
  skip: !connectionString && "Set TEST_DATABASE_URL to a disposable database with a name ending in _test.",
  timeout: 60000,
}, async (t) => {
  const url = new URL(connectionString);
  assert.match(url.pathname, /_test$/, "Use a dedicated test database ending in _test.");
  const schema = `postpilot_${randomUUID().replaceAll("-", "")}`;
  const admin = createDatabase(url.href);
  const directory = await mkdtemp(join(tmpdir(), "postpilot-images-"));
  const stub = providerStub();
  let db;
  let server;
  t.after(async () => {
    server?.closeAllConnections();
    server?.close();
    stub.closeAllConnections();
    stub.close();
    await db?.end();
    await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    await admin.end();
    await rm(directory, { force: true, recursive: true });
  });
  await admin.query(`CREATE SCHEMA ${schema}`);
  url.searchParams.set("options", `-c search_path=${schema}`);
  db = createDatabase(url.href);
  await Promise.all([migrate(db), migrate(db)]);
  const config = loadConfig({
    JWT_SECRET: randomUUID() + randomUUID(), CLIENT_URL: origin, IMAGE_STORAGE_DIR: directory,
  });
  const upstream = new OpenAI({ apiKey: "test-key", baseURL: `${await listen(stub)}/v1`, maxRetries: 0 });
  server = createServer(createApp({ config, db, ai: createAI(config, upstream) }));
  const api = `${await listen(server)}/api`;
  async function call(route, { base = api, method = "GET", token, body, headers = {} } = {}) {
    const response = await fetch(base + route, {
      method, headers: {
        ...headers, ...(body ? { "Content-Type": "application/json" } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      }, body: body ? JSON.stringify(body) : undefined,
    });
    const contentType = response.headers.get("Content-Type") || "";
    const payload = contentType.includes("application/json") ? await response.json() : undefined;
    return { status: response.status, data: payload?.data, error: payload?.error, response };
  }
  const post = (route, body, token) => call(route, { method: "POST", body, token });
  const put = (route, body, token) => call(route, { method: "PUT", body, token });
  const remove = (route, token) => call(route, { method: "DELETE", token });
  const first = new Date(Math.ceil((Date.now() + 3600000) / 60000) * 60000);
  let token;
  let otherToken;
  let draft;
  let scheduled;
  let image;
  let worker;

  await t.test("health, registration, login, logout and web origin checks", async () => {
    assert.deepEqual((await call("/health")).data, { status: "ok", database: "ok" });
    assert.equal((await call("/posts")).status, 401);
    const registered = await post("/auth/register", credentials);
    assert.equal(registered.status, 201);
    assert.equal(registered.data.user.email, credentials.email);
    assert.equal(registered.data.user.password_hash, undefined);
    assert.equal((await post("/auth/register", { ...credentials, email: credentials.email.toUpperCase() })).status, 409);
    assert.equal((await post("/auth/login", { ...credentials, password: "wrong-password" })).error.code, "INVALID_LOGIN");
    assert.equal((await post("/auth/logout", null, registered.data.token)).status, 204);
    assert.equal((await call("/auth/me", { token: registered.data.token })).status, 401);
    const result = await post("/auth/login", credentials);
    assert.equal(result.status, 200);
    token = result.data.token;
    const account = await post("/auth/register", { ...credentials, email: "other@example.test" });
    assert.equal(account.status, 201);
    otherToken = account.data.token;

    const web = await call("/auth/login", {
      method: "POST", body: credentials, headers: { Origin: origin, "X-PostPilot-Client": "web" },
    });
    assert.equal(web.status, 200);
    assert.equal(web.data.token, undefined);
    assert.equal(web.response.headers.get("access-control-allow-origin"), origin);
    assert.match(web.response.headers.get("set-cookie"), /HttpOnly/);
    const cookie = web.response.headers.get("set-cookie").split(";")[0];
    assert.equal((await call("/auth/me", { headers: { Cookie: cookie, Origin: origin } })).status, 200);
    assert.equal((await call("/auth/logout", { method: "POST", headers: { Cookie: cookie, Origin: "https://other.example" } })).status, 403);
    assert.equal((await call("/auth/logout", { method: "POST", headers: { Cookie: cookie, Origin: origin } })).status, 204);
    assert.equal((await call("/auth/me", { headers: { Cookie: cookie, Origin: origin } })).status, 401);
  });

  await t.test("business and personal profile ownership", async () => {
    assert.equal((await call("/business", { token })).data, null);
    assert.equal((await post("/ai/generate-content", brief, token)).error.code, "BUSINESS_REQUIRED");
    assert.equal((await post("/business", business, token)).status, 201);
    assert.equal((await post("/business", business, token)).status, 409);
    assert.deepEqual((await put("/business", { ...business, keywords: ["stationery"] }, token)).data.keywords, ["stationery"]);
    assert.equal((await call("/business", { token: otherToken })).data, null);
    assert.equal((await put("/users/profile", { fullName: "Ari", email: "new@example.test" }, token)).status, 400);
    assert.equal((await put("/users/profile", { fullName: "Ari", email: credentials.email }, token)).data.fullName, "Ari");
  });

  await t.test("AI generation, regeneration, errors, image bytes and access control", async () => {
    const copy = await post("/ai/generate-content", brief, token);
    assert.equal(copy.status, 200, JSON.stringify(copy.error));
    assert.deepEqual(copy.data, generatedContent);
    const regen = await post("/ai/regenerate-content", { ...brief, previous: generatedContent }, token);
    assert.equal(regen.data.title, "Another new page");
    assert.equal((await post("/ai/generate-content", { ...brief, topic: "Rate limit" }, token)).error.code, "AI_RATE_LIMIT");
    assert.equal((await post("/ai/generate-content", { ...brief, topic: "Credits exhausted" }, token)).error.code, "AI_CREDITS_EXHAUSTED");
    assert.equal((await post("/ai/generate-content", { ...brief, topic: "Invalid response" }, token)).error.code, "AI_INVALID_RESPONSE");
    image = (await post("/ai/generate-image", copy.data, token)).data;
    const variant = await post("/ai/regenerate-image", copy.data, token);
    assert.notEqual(variant.data.imageId, image.imageId);
    const retrieved = await call(image.imageUrl.slice(4), { token });
    assert.equal(retrieved.response.headers.get("content-type"), "image/png");
    assert.deepEqual(Buffer.from(await retrieved.response.arrayBuffer()), png);
    assert.equal((await call(image.imageUrl.slice(4), { token: otherToken })).status, 404);
    assert.equal((await call(image.imageUrl.slice(4))).status, 401);
  });

  await t.test("Workers AI content, regeneration, JPEG download and provider errors", async () => {
    const accountId = "a".repeat(32);
    const workersConfig = loadConfig({
      JWT_SECRET: config.jwtSecret, CLIENT_URL: origin, IMAGE_STORAGE_DIR: directory,
      CLOUDFLARE_ACCOUNT_ID: accountId, CLOUDFLARE_API_TOKEN: "local-workers-ai-test-token",
    });
    assert.equal(workersConfig.aiProvider, "cloudflare");
    const respond = (result) => Response.json({ success: true, result, errors: [] });
    const upstream = async (url, { method, headers, body }) => {
      assert.equal(url.origin, "https://api.cloudflare.com");
      assert.equal(method, "POST");
      assert.equal(headers.Authorization, "Bearer local-workers-ai-test-token");
      const request = JSON.parse(body);
      const prefix = `/client/v4/accounts/${accountId}/ai/run/`;
      if (url.pathname === prefix + workersConfig.cloudflareAI.imageModel) {
        assert.match(request.prompt, /Paper Garden/);
        assert.match(request.prompt, /paper notebook/);
        assert.ok(request.prompt.length <= 2048);
        return respond({ image: jpeg.toString("base64") });
      }
      assert.equal(url.pathname, prefix + workersConfig.cloudflareAI.textModel);
      assert.equal(request.response_format.type, "json_schema");
      assert.equal(request.messages[0].role, "system");
      const context = JSON.parse(request.messages[1].content);
      assert.equal(context.business.businessName, business.businessName);
      if (context.topic === "Bad token") {
        return Response.json({ success: false, errors: [{ code: 10000 }] }, { status: 401 });
      }
      if (context.topic === "Retired model") {
        return Response.json({ success: false, errors: [{ code: 5028 }] }, { status: 410 });
      }
      if (context.topic === "Invalid response") return respond({ response: { title: "Incomplete" } });
      return respond({ response: context.previous
        ? JSON.stringify({ ...generatedContent, title: "Revised by Workers AI" })
        : generatedContent });
    };
    const cf = createServer(createApp({ db, config: workersConfig, ai: createCloudflareAI(workersConfig, upstream) }));
    t.after(() => { cf.closeAllConnections(); cf.close(); });
    const base = `${await listen(cf)}/api`;
    const generate = (path, body) => call(path, { base, token, method: "POST", body });
    const content = await generate("/ai/generate-content", brief);
    assert.equal(content.status, 200);
    assert.deepEqual(content.data, generatedContent);
    assert.equal((await generate("/ai/regenerate-content", { ...brief, previous: content.data })).data.title, "Revised by Workers AI");
    assert.equal((await generate("/ai/generate-content", { ...brief, topic: "Bad token" })).error.code, "AI_CLOUDFLARE_AUTH");
    assert.equal((await generate("/ai/generate-content", { ...brief, topic: "Retired model" })).error.code, "AI_MODEL_UNAVAILABLE");
    assert.equal((await generate("/ai/generate-content", { ...brief, topic: "Invalid response" })).error.code, "AI_INVALID_RESPONSE");

    const generated = await generate("/ai/generate-image", content.data);
    assert.equal(generated.status, 201);
    const variant = await generate("/ai/regenerate-image", content.data);
    assert.equal(variant.status, 201);
    assert.notEqual(variant.data.imageId, generated.data.imageId);
    const path = generated.data.imageUrl.slice(4);
    const head = await call(path, { base, token, method: "HEAD" });
    assert.equal(head.response.headers.get("content-type"), "image/jpeg");
    const download = await call(path, { base, token });
    assert.equal(download.response.headers.get("content-type"), "image/jpeg");
    assert.deepEqual(Buffer.from(await download.response.arrayBuffer()), jpeg);
    assert.equal((await call(path, { base, token: otherToken })).status, 404);
  });

  await t.test("draft CRUD, filtering, pagination, user isolation and schedule idempotency", async () => {
    const input = { ...brief, ...generatedContent, imageId: image.imageId, clientRequestId: randomUUID() };
    const created = await post("/posts", input, token);
    assert.equal(created.status, 201);
    assert.equal(created.data.imageUrl, image.imageUrl);
    draft = created.data;
    assert.equal((await post("/posts", input, token)).data.id, draft.id);
    assert.equal((await call(`/posts/${draft.id}`, { token: otherToken })).status, 404);
    assert.equal((await put(`/posts/${draft.id}`, input, otherToken)).status, 404);
    assert.equal((await call("/posts?status=draft&search=NEW&page=1&pageSize=1", { token })).data.total, 1);
    assert.equal((await call("/posts", { token: otherToken })).data.total, 0);
    const newTitle = "The second draft";
    assert.equal((await put(`/posts/${draft.id}`, { ...input, title: newTitle }, token)).data.title, newTitle);
    assert.equal((await post("/schedules", { ...slot(new Date(0)), postId: draft.id }, token)).error.code, "PAST_SCHEDULE");

    const request = { ...slot(first), postId: draft.id };
    const duplicates = await Promise.all([post("/schedules", request, token), post("/schedules", request, token)]);
    assert.deepEqual(duplicates.map((item) => item.status).sort(), [200, 201]);
    assert.equal(duplicates[0].data.id, duplicates[1].data.id);
    scheduled = duplicates[0].data;
    assert.equal((await call(`/schedules/${scheduled.id}`, { token: otherToken })).status, 404);
    assert.equal((await post("/schedules", { ...request, localTime: "00:00" }, token)).status, 409);
    assert.equal((await call("/schedules?pageSize=1", { token })).data.total, 1);

    const editedAt = new Date(first.getTime() + 60000);
    const changed = await put(`/schedules/${scheduled.id}`, slot(editedAt), token);
    assert.equal(changed.status, 200);
    assert.equal(changed.data.nextRunAt, editedAt.toISOString());
    scheduled = changed.data;
    assert.equal((await call("/dashboard/upcoming", { token })).data[0].id, scheduled.id);
  });

  await t.test("concurrent workers publish a snapshot once and refresh actual dashboard data", async () => {
    const clock = () => new Date(scheduled.nextRunAt);
    worker = createScheduler({ db, clock, logger: quiet });
    const other = createScheduler({ db, clock, logger: quiet });
    await Promise.all([worker.tick(), other.tick(), other.tick()]);
    await worker.tick();
    const summary = (await call("/dashboard/stats", { token })).data;
    assert.equal(summary.published, 1);
    assert.equal(summary.scheduled, 0);
    assert.equal(summary.publicationCount, 1);
    const feed = (await call("/published-posts", { token })).data;
    assert.equal(feed.total, 1);
    assert.equal(feed.items[0].content.title, "The second draft");
    assert.equal((await call("/published-posts", { token: otherToken })).data.total, 0);
    assert.equal((await call("/dashboard/activity", { token })).data.items.filter((item) => item.action === "published").length, 1);
    assert.equal((await call(`/schedules/${scheduled.id}`, { token })).data.isActive, false);
  });

  await t.test("recurrence projects calendar entries, publishes, and can be cancelled without removing the feed", async () => {
    const created = (await post("/posts", { ...brief, ...generatedContent }, token)).data;
    const start = new Date(first.getTime() + 120000);
    const schedule = (await post("/schedules", { ...slot(start, { frequency: "daily" }), postId: created.id }, token)).data;
    const to = new Date(start.getTime() + 3 * 86400000);
    const list = await call(`/schedules/calendar?from=${start.toISOString()}&to=${to.toISOString()}`, { token });
    assert.equal(list.data.filter((item) => item.id === schedule.id).length, 3);
    await createScheduler({ db, clock: () => start, logger: quiet }).tick();
    const next = (await call(`/schedules/${schedule.id}`, { token })).data;
    assert.equal(new Date(next.nextRunAt) - start, 86400000);
    assert.equal((await call(`/posts/${created.id}`, { token })).data.status, "scheduled");
    assert.equal((await remove(`/schedules/${schedule.id}`, token)).status, 204);
    await createScheduler({ db, clock: () => to, logger: quiet }).tick();
    assert.equal((await call(`/posts/${created.id}`, { token })).data.status, "published");
    assert.equal((await call("/published-posts", { token })).data.total, 2);
    assert.equal((await remove(`/posts/${created.id}`, token)).status, 204);
    assert.equal((await call(`/posts/${created.id}`, { token })).status, 404);

    const pending = (await post("/posts", { ...brief, ...generatedContent }, token)).data;
    const cancelled = (await post("/schedules", { ...slot(start), postId: pending.id }, token)).data;
    assert.equal((await remove(`/schedules/${cancelled.id}`, token)).status, 204);
    await createScheduler({ db, clock: () => to, logger: quiet }).tick();
    assert.equal((await call(`/posts/${pending.id}`, { token })).data.status, "draft");
  });

  await t.test("three backoff retries roll back the feed on failure, then manual retry safely publishes", async () => {
    const created = (await post("/posts", { ...brief, ...generatedContent }, token)).data;
    let now = new Date(first.getTime() + 180000);
    const schedule = (await post("/schedules", { ...slot(now), postId: created.id }, token)).data;
    await db.query("UPDATE schedules SET next_run_at=next_run_at + interval '1 microsecond' WHERE id=$1", [schedule.id]);
    now = new Date(now.getTime() + 1);
    const failing = createScheduler({ db, clock: () => now, logger: quiet, publish: async (tx, job) => {
      await publishToFeed(tx, job);
      throw new PublicationError("Temporary destination failure.", true);
    } });
    for (let i = 0; i <= 3; i++) {
      await failing.tick();
      const { rows: [job] } = await db.query("SELECT * FROM publication_jobs WHERE schedule_id=$1", [schedule.id]);
      assert.equal(job.attempt_count, i + 1);
      assert.equal(job.status, i === 3 ? "failed" : "retry");
      assert.equal((await call("/published-posts", { token })).data.total, 1);
      if (i < 3) {
        assert.equal(job.next_retry_at - now, 60000 * 2 ** i);
        assert.equal(await failing.tick(), 0);
        now = job.next_retry_at;
      }
    }
    const stats = (await call("/dashboard/stats", { token })).data;
    assert.equal(stats.failed, 1);
    assert.equal(stats.failedJobs[0].attempts, 4);
    assert.equal(stats.failedJobs[0].lastError, "Temporary destination failure.");
    assert.equal((await post(`/schedules/${schedule.id}/retry`, null, token)).status, 202);
    assert.equal((await post(`/schedules/${schedule.id}/retry`, null, token)).status, 409);
    const recovered = createScheduler({ db, clock: () => now, logger: quiet });
    await recovered.tick();
    await recovered.tick();
    assert.equal((await call("/dashboard/stats", { token })).data.failed, 0);
    assert.equal((await call("/published-posts", { token })).data.total, 2);
  });

  await t.test("a worker can reclaim an expired lease from a stopped process", async () => {
    const created = (await post("/posts", { ...brief, ...generatedContent }, token)).data;
    const start = new Date(first.getTime() + 240000);
    const schedule = (await post("/schedules", { ...slot(start), postId: created.id }, token)).data;
    await db.query(`
      INSERT INTO publication_jobs(post_id,schedule_id,scheduled_occurrence,idempotency_key,status,next_retry_at,
        locked_at,lease_id,attempt_count)
      VALUES ($1,$2,$3,$4,'processing',$3,$3,gen_random_uuid(),1)
    `, [created.id, schedule.id, start, `${schedule.id}:stale-test`]);
    await createScheduler({ db, clock: () => start, logger: quiet }).tick();
    assert.equal((await call(`/posts/${created.id}`, { token })).data.status, "scheduled");
    const afterRestart = new Date(start.getTime() + 6 * 60000);
    await Promise.all([1, 2].map(() => createScheduler({ db, clock: () => afterRestart, logger: quiet }).tick()));
    const { rows: [job] } = await db.query("SELECT status,attempt_count,lease_id FROM publication_jobs WHERE schedule_id=$1", [schedule.id]);
    assert.deepEqual(job, { status: "published", attempt_count: 2, lease_id: null });
    assert.equal((await call("/published-posts", { token })).data.total, 3);
  });
});
