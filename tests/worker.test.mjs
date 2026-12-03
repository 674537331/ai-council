import assert from "node:assert/strict";
import { test } from "node:test";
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

