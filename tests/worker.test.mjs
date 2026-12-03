import assert from "node:assert/strict";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import worker from "../index.ts";

test("serves a visitor page without displaying runtime configuration", async () => {
  const env = {
    NEWAPI_BASE_URL: "https://gateway.example.test",
    NEWAPI_API_KEY: "fixture-only-secret",
    GEMINI_MODEL: "gemini-fixture",
  };
  const response = await worker.fetch(new Request("https://site.example.test/"), env);
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type"), /^text\/html/);
  const html = await response.text();
  assert.match(html, /name="viewport"/);
  assert.match(html, /AI Council/);
  for (const value of Object.values(env)) assert.ok(!html.includes(value));
  assert.equal((await worker.fetch(new Request("https://site.example.test/.env"), env)).status, 404);
});

test("exposes the MCP discovery route on the Worker entrypoint", async () => {
  const response = await worker.fetch(new Request("https://site.example.test/mcp", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "server/discover" }),
  }), {});
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).result.supportedVersions, ["2026-07-28"]);
});

test("builds a deployable config locally without reading or transmitting Secrets", async () => {
  const env = { NEWAPI_BASE_URL: "https://private.example.test", NEWAPI_API_KEY: "fixture-api-secret" };
  const response = await worker.fetch(new Request("https://site.example.test/setup"), env);
  assert.equal(response.status, 200);
  const policy = response.headers.get("content-security-policy");
  assert.match(policy, /default-src 'none'/);
  assert.match(policy, /form-action 'none'/);
  const html = await response.text();
  for (const value of Object.values(env)) assert.ok(!html.includes(value));
  const events = {};
  const form = { addEventListener: (key, handler) => { events[key] = handler; }, checkValidity: () => true };
  const elements = {
    options: form, configuration: {}, status: {}, copy: { addEventListener() {} },
    models: { value: "gemini-fast\ngemini-deep， gemini-fast", setCustomValidity() {} },
    default_mode: { value: "deep" },
    default_rounds: { value: "3", valueAsNumber: 3 },
    timeout_seconds: { value: "30", valueAsNumber: 30 },
    rate_limit_per_minute: { value: "12", valueAsNumber: 12 },
    temperature: { value: "" },
  };
  const script = html.match(/<script>([\s\S]+)<\/script>/)[1];
  runInNewContext(script, { TextEncoder, document: { getElementById: (id) => elements[id] } });
  assert.deepEqual(JSON.parse(elements.configuration.value), {
    models: ["gemini-fast", "gemini-deep"], default_mode: "deep", default_rounds: 3,
    timeout_seconds: 30, rate_limit_per_minute: 12,
  });
  elements.temperature.value = "0";
  elements.temperature.valueAsNumber = 0;
  events.input();
  assert.equal(JSON.parse(elements.configuration.value).temperature, 0);
  assert.equal((await worker.fetch(new Request("https://site.example.test/setup", { method: "POST" }), env)).status, 405);
});

