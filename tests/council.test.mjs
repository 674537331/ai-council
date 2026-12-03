import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { handleMcp } from "../lib/council-mcp.ts";

const migrations = new URL("../drizzle/", import.meta.url);
const SQL = readdirSync(migrations).filter((name) => name.endsWith(".sql")).sort()
  .map((name) => readFileSync(new URL(name, migrations), "utf8")).join("\n");
const KEY = "test-only-gemini-secret";
const BASE = "https://gateway.example.test/v1";
const MODEL = "gemini-test-model";
const DATA = { question: "请评估测试方案", chatgpt_position: "我建议先做小范围测试" };

function fixture(t, respond = undefined) {
  const db = new DatabaseSync(":memory:");
  db.exec(SQL);
  t.after(() => db.close());
  const env = {
    NEWAPI_BASE_URL: BASE,
    NEWAPI_API_KEY: KEY,
    GEMINI_MODEL: MODEL,
    DB: {
      prepare(sql) {
        const stmt = db.prepare(sql);
        return {
          bind(...args) {
            return {
              async first() { return stmt.get(...args) ?? null; },
              async run() { return stmt.run(...args); },
              batchResult() { return { results: stmt.all(...args) }; },
            };
          },
        };
      },
      async batch(statements) {
        db.exec("BEGIN");
        try {
          const results = statements.map((stmt) => stmt.batchResult());
          db.exec("COMMIT");
          return results;
        } catch (error) {
          db.exec("ROLLBACK");
          throw error;
        }
      },
    },
  };
  const requests = [];
  const fetcher = async (url, init) => {
    const body = init.body ? JSON.parse(init.body) : null;
    requests.push({ url, init, body });
    assert.equal(init.headers.get("Authorization"), "Bearer " + KEY);
    assert.equal(init.redirect, "manual");
    assert.equal(init.cache, "no-store");
    if (body) {
      assert.equal(Object.hasOwn(body, "max_tokens"), false);
      assert.equal(Object.hasOwn(body, "max_completion_tokens"), false);
    }
    if (respond) return respond(url, init, body);
    if (url === BASE + "/models") {
      return Response.json({ data: [{ id: MODEL }, { id: "other-model" }, { id: MODEL }] });
    }
    assert.equal(url, BASE + "/chat/completions");
    assert.equal(body.model, MODEL);
    assert.equal(body.stream, false);
    return Response.json({
      choices: [{ message: { content: "用边界条件补充验证", reasoning_content: KEY }, finish_reason: "stop" }],
      usage: { prompt_tokens: 75, completion_tokens: 21, total_tokens: 96 },
    });
  };
  async function rpc(method, params, owner = "current-account") {
    const request = new Request("https://site.example.test/mcp", {
      method: "POST",
      headers: { "content-type": "application/json", "oai-authenticated-user-id": owner },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
    const response = await handleMcp(request, env, fetcher);
    const raw = await response.text();
    assert.equal(raw.includes(KEY), false);
    assert.equal(raw.includes(BASE), false);
    return JSON.parse(raw);
  }
  async function call(name, args, owner) {
    const reply = await rpc("tools/call", { name, arguments: args }, owner);
    return { error: !!reply.result.isError, data: JSON.parse(reply.result.content[0].text) };
  }
  return { db, env, requests, rpc, call };
}

function continuation(token, previous) {
  return { ...DATA, chatgpt_position: "加入边界条件", previous_gemini: previous, next_token: token };
}

test("discovers the tools and UI resource and negotiates a supported older client", async (t) => {
  const { rpc, requests } = fixture(t);
  const version = await rpc("server/discover");
  assert.deepEqual(version.result, { supportedVersions: ["2026-07-28"], capabilities: { tools: {}, resources: {} } });
  const listed = await rpc("tools/list");
  assert.deepEqual(listed.result.tools.map((tool) => tool.name), [
    "council_test_connection", "council_list_models", "council_gemini_review", "council_review",
  ]);
  const tool = listed.result.tools.find(({ name }) => name === "council_gemini_review");
  const uri = tool._meta.ui.resourceUri;
  const { result: { resources } } = await rpc("resources/list");
  assert.equal(resources[0].uri, uri);
  const { result: { contents } } = await rpc("resources/read", { uri });
  assert.equal(contents[0].mimeType, "text/html;profile=mcp-app");
  assert.ok(tool.outputSchema.required.includes("gemini_response"));
  const initialize = await rpc("initialize", { protocolVersion: "2025-06-18" });
  assert.equal(initialize.result.protocolVersion, "2025-06-18");
  assert.match(initialize.result.instructions, /native ChatGPT/);
  assert.equal(requests.length, 0);
});

test("lists models without a configured Gemini alias and makes one bounded connection probe", async (t) => {
  const { env, call, requests } = fixture(t);
  delete env.GEMINI_MODEL;
  env.NEWAPI_BASE_URL = "https://gateway.example.test";
  const listing = await call("council_list_models", { gemini_only: true });
  assert.deepEqual(listing.data.models, [MODEL]);
  assert.equal(listing.data.configured_model_available, null);
  assert.equal(requests[0].init.method, "GET");

  env.GEMINI_MODEL = MODEL;
  const connection = await call("council_test_connection");
  assert.equal(connection.data.connected, true);
  assert.equal(connection.data.model, MODEL);
  assert.match(requests[1].body.messages[0].content, /^Reply with/);
  assert.equal(requests.length, 2);
});

test("stops before contacting NewAPI when required server secrets are missing", async (t) => {
  const { env, requests, call } = fixture(t);
  delete env.NEWAPI_API_KEY;
  delete env.GEMINI_MODEL;
  const reply = await call("council_review", DATA);
  assert.equal(reply.error, true);
  assert.equal(reply.data.error, "configuration_required");
  assert.deepEqual(reply.data.missing_secrets, ["NEWAPI_API_KEY", "GEMINI_MODEL"]);
  assert.equal(requests.length, 0);
});

test("runs two quick rounds by default and stores no review text", async (t) => {
  const { call, requests, db } = fixture(t);
  const first = await call("council_review", DATA);
  assert.equal(first.error, false);
  assert.equal(first.data.mode, "quick");
  assert.equal(first.data.round, 1);
  assert.equal(first.data.total_rounds, 2);
  assert.equal(first.data.usage.output_tokens, 21);
  const row = db.prepare("SELECT * FROM council_continuation").get();
  assert.deepEqual(Object.keys(row).sort(), ["expires", "mode", "model", "owner", "round", "token", "total"]);
  assert.equal(row.model, MODEL);
  assert.equal(JSON.stringify(row).includes(DATA.question), false);
  assert.equal(JSON.stringify(row).includes(first.data.gemini_response), false);
  const second = await call("council_review", continuation(first.data.next_token, first.data.gemini_response));
  assert.equal(second.data.round, 2);
  assert.equal(second.data.next_token, null);
  assert.equal(requests.length, 2);
  assert.equal(db.prepare("SELECT count(*) AS n FROM council_continuation").get().n, 0);
});

test("supports three deep rounds and refuses a fourth or a replay", async (t) => {
  const { call, requests } = fixture(t);
  const denied = await call("council_review", { ...DATA, mode: "deep", rounds: 4 });
  assert.equal(denied.data.error, "invalid_arguments");
  const first = await call("council_review", { ...DATA, mode: "deep", rounds: 3 });
  const secondArgs = continuation(first.data.next_token, first.data.gemini_response);
  const [a, b] = await Promise.all([call("council_review", secondArgs), call("council_review", secondArgs)]);
  const successful = [a, b].filter((reply) => !reply.error);
  assert.equal(successful.length, 1);
  assert.ok([a, b].some((reply) => reply.data.error === "continuation_unavailable"));
  const second = successful[0].data;
  const third = await call("council_review", continuation(second.next_token, second.gemini_response));
  assert.equal(third.data.round, 3);
  assert.equal(third.data.next_token, null);
  assert.equal(requests.length, 3);
});

test("keeps the independent response blind and uses the discussion prompt when requested", async (t) => {
  const { call, requests } = fixture(t);
  const bad = await call("council_review", { ...DATA, mode: "independent" });
  assert.equal(bad.data.error, "invalid_arguments");
  const independent = await call("council_review", { question: DATA.question, mode: "independent" });
  assert.equal(independent.data.total_rounds, 1);
  assert.equal(independent.data.next_token, null);
  assert.deepEqual(JSON.parse(requests[0].body.messages[1].content), { question: DATA.question });
  const discussion = await call("council_review", { ...DATA, mode: "discussion" });
  assert.equal(discussion.data.total_rounds, 2);
  assert.match(requests[1].body.messages[0].content, /与 ChatGPT 就同一问题交换观点/);
});

test("prevents a different Site caller from continuing the review", async (t) => {
  const { call, requests } = fixture(t);
  const first = await call("council_review", DATA);
  const args = continuation(first.data.next_token, first.data.gemini_response);
  const rejected = await call("council_review", args, "different-account");
  assert.equal(rejected.data.error, "continuation_unavailable");
  assert.equal(requests.length, 1);
  assert.equal((await call("council_review", args)).data.round, 2);
});

test("expires continuation metadata and rejects oversized UTF-8 text", async (t) => {
  const { call, db, requests } = fixture(t);
  const first = await call("council_review", DATA);
  db.prepare("UPDATE council_continuation SET expires = 0").run();
  const expired = await call("council_review", continuation(first.data.next_token, first.data.gemini_response));
  assert.equal(expired.data.error, "continuation_unavailable");
  const long = await call("council_review", { ...DATA, question: "中".repeat(1667) });
  assert.equal(long.data.error, "invalid_arguments");
  await call("council_list_models");
  assert.equal(db.prepare("SELECT count(*) AS n FROM council_continuation").get().n, 0);
  assert.equal(requests.length, 2);
});

test("enforces the shared call budget across connection tests, reviews and model lists", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-03T00:00:00Z") });
  const { call, requests } = fixture(t);
  const calls = await Promise.all(Array.from({ length: 12 }, () => call("council_list_models")));
  assert.ok(calls.every((reply) => !reply.error));
  const denied = await call("council_test_connection");
  assert.equal(denied.data.error, "council_rate_limit");
  assert.equal(requests.length, 12);
  t.mock.timers.tick(60_000);
  assert.equal((await call("council_test_connection")).data.connected, true);
});

test("sanitizes upstream failures and never retries", async (t) => {
  const { call, requests, db } = fixture(t, () => Response.json({ error: KEY }, { status: 401 }));
  const failed = await call("council_review", DATA);
  assert.equal(failed.data.error, "upstream_auth");
  assert.equal(requests.length, 1);
  assert.equal(db.prepare("SELECT count(*) AS n FROM council_continuation").get().n, 0);
});

test("refuses an upstream redirect without forwarding the credential", async (t) => {
  const { call, requests } = fixture(t, () => new Response(null, {
    status: 302,
    headers: { Location: "https://elsewhere.example.test" },
  }));
  const rejected = await call("council_test_connection");
  assert.equal(rejected.data.error, "upstream_redirect");
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, BASE + "/chat/completions");
});

test("aborts a stalled upstream connection at the configured deadline", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let observeRequest;
  const started = new Promise((resolve) => { observeRequest = resolve; });
  const { call, requests } = fixture(t, (_url, init) => new Promise((_resolve, reject) => {
    init.signal.addEventListener("abort", () => reject(init.signal.reason), { once: true });
    observeRequest();
  }));
  const response = call("council_test_connection");
  await started;
  t.mock.timers.tick(15_000);
  assert.equal((await response).data.error, "upstream_timeout");
  assert.equal(requests.length, 1);
});

test("never echoes the key from a model response or sends it as review text", async (t) => {
  const { call, requests } = fixture(t, () => Response.json({
    choices: [{ message: { content: "echo " + KEY }, finish_reason: "stop" }],
  }));
  const denied = await call("council_review", { ...DATA, chatgpt_position: KEY });
  assert.equal(denied.data.error, "invalid_arguments");
  const cleaned = await call("council_review", { ...DATA, rounds: 1 });
  assert.match(cleaned.data.gemini_response, /已隐藏/);
  assert.equal(requests.length, 1);
});


test("reports the upstream output limit when it returns only reasoning", async (t) => {
  const { call, requests } = fixture(t, () => Response.json({
    choices: [{ message: { content: null, reasoning_content: KEY }, finish_reason: "length" }],
  }));
  const reply = await call("council_review", DATA);
  assert.equal(reply.data.error, "output_budget_exhausted");
  assert.equal(requests.length, 1);
});

test("returns the full visible review text from the configured model", async (t) => {
  const longReply = "审核通过。".repeat(420);
  const { call, requests } = fixture(t, () => Response.json({
    choices: [{ message: { content: longReply }, finish_reason: "stop" }],
  }));
  const reply = await call("council_review", { ...DATA, rounds: 1 });
  assert.equal(reply.data.gemini_response, longReply);
  assert.equal(reply.data.truncated, false);
  assert.equal(requests.length, 1);
});

test("returns a standalone Gemini reply once, with the original visible text and UI data", async (t) => {
  const { rpc, requests, db } = fixture(t);
  const reply = await rpc("tools/call", {
    name: "council_gemini_review", arguments: { question: DATA.question, draft: DATA.chatgpt_position },
  });
  const result = JSON.parse(reply.result.content[0].text);
  assert.deepEqual(reply.result.structuredContent, result);
  assert.equal(result.gemini_response, "用边界条件补充验证");
  assert.equal(result.model, MODEL);
  assert.equal(Object.hasOwn(result, "next_token"), false);
  assert.deepEqual(JSON.parse(requests[0].body.messages[1].content), {
    question: DATA.question, draft: DATA.chatgpt_position,
  });
  assert.equal(requests.length, 1);
  assert.equal(db.prepare("SELECT count(*) AS n FROM council_continuation").get().n, 0);
});

test("passes through configured models and parameters, and pins the first model across rounds", async (t) => {
  const alternate = "review-fast";
  const { env, call, requests } = fixture(t, (url) => url.endsWith("/models")
    ? Response.json({ data: [{ id: MODEL }, { id: alternate }] })
    : Response.json({ choices: [{ message: { content: "审核完成" }, finish_reason: "stop" }] }));
  env.COUNCIL_OPTIONS = JSON.stringify({ models: [alternate], default_mode: "deep", default_rounds: 3, temperature: 0 });
  const listing = await call("council_list_models", { gemini_only: true });
  assert.deepEqual(listing.data.configured_models, [{ id: MODEL, available: true }, { id: alternate, available: true }]);
  assert.ok(listing.data.models.includes(alternate));
  assert.equal((await call("council_test_connection", { model: alternate })).data.model, alternate);
  assert.equal((await call("council_gemini_review", { question: DATA.question, model: "unconfigured" })).data.error, "invalid_arguments");
  const direct = await call("council_gemini_review", { question: DATA.question, model: alternate });
  assert.equal(direct.data.model, alternate);
  assert.deepEqual(JSON.parse(requests[2].body.messages[1].content), { question: DATA.question });
  const first = await call("council_review", { ...DATA, model: alternate });
  assert.equal(first.data.mode, "deep");
  assert.equal(first.data.total_rounds, 3);
  const next = continuation(first.data.next_token, first.data.gemini_response);
  assert.equal((await call("council_review", { ...next, model: MODEL })).data.error, "invalid_arguments");
  const second = await call("council_review", next);
  assert.equal(second.data.model, alternate);
  assert.equal(second.data.round, 2);
  assert.ok(requests.slice(1).every(({ body }) => body.model === alternate && body.temperature === 0));
});

test("applies custom call limits and preserves blind default independent mode", async (t) => {
  const { env, call, requests } = fixture(t);
  env.COUNCIL_OPTIONS = JSON.stringify({ default_mode: "independent", default_rounds: 3, rate_limit_per_minute: 1 });
  const result = await call("council_review", DATA);
  assert.equal(result.data.total_rounds, 1);
  assert.equal(result.data.next_token, null);
  assert.deepEqual(JSON.parse(requests[0].body.messages[1].content), { question: DATA.question });
  assert.equal((await call("council_gemini_review", { question: DATA.question })).data.error, "council_rate_limit");
  assert.equal(requests.length, 1);
});

test("resumes a pre-upgrade continuation and rejects invalid Site options before calling upstream", async (t) => {
  const { env, call, requests, db } = fixture(t);
  const token = crypto.randomUUID();
  db.prepare("INSERT INTO council_continuation (token, owner, mode, round, total, expires) VALUES (?, ?, ?, ?, ?, ?)")
    .run(token, "current-account", "quick", 2, 2, Date.now() + 60000);
  env.COUNCIL_OPTIONS = JSON.stringify({ models: [KEY] });
  const invalid = await call("council_list_models");
  assert.equal(invalid.data.error, "invalid_configuration");
  assert.equal(requests.length, 0);
  delete env.COUNCIL_OPTIONS;
  assert.equal((await call("council_review", continuation(token, "旧轮次意见"))).data.model, MODEL);
});

test("renders the UI result as text when a host sends the tool reply", async (t) => {
  const { rpc } = fixture(t);
  const uri = "ui://ai-council/gemini-review.html";
  const { result } = await rpc("resources/read", { uri });
  const script = result.contents[0].text.match(/<script>([\s\S]+)<\/script>/)[1];
  const elements = { answer: {}, model: {}, notice: {} };
  const events = new Map();
  const messages = [];
  const parent = { postMessage: (message) => messages.push(message) };
  const window = { parent, addEventListener: (name, listener) => events.set(name, listener) };
  const document = { getElementById: (id) => elements[id], body: { getBoundingClientRect: () => ({ height: 130 }) } };
  class ResizeObserver { observe() {} }
  runInNewContext(script, { window, document, ResizeObserver });
  assert.equal(messages[0].method, "ui/initialize");
  const deliver = (data) => events.get("message")({ source: parent, data: { jsonrpc: "2.0", ...data } });
  deliver({ id: messages[0].id, result: {} });
  assert.equal(messages[1].method, "ui/notifications/initialized");
  const text = "<b>原标题</b>\n直接显示";
  deliver({ method: "ui/notifications/tool-result", params: { structuredContent: { model: MODEL, gemini_response: text, truncated: true } } });
  assert.equal(elements.answer.textContent, text);
  assert.equal(elements.model.textContent, MODEL);
  assert.equal(elements.notice.hidden, false);
});
