// Release 2026.12.16-2 worker-update tests: health enrichment, structured
// error codes, 405 Allow headers, MCP body cap, deadline-monitor health.
// No network, no secrets.
import test from "node:test";
import assert from "node:assert/strict";
import worker from "../cloudflare/executive-agent-research.mjs";
import deadline from "../cloudflare/executive-deadline-monitor.mjs";

const env = { SUPABASE_URL: "https://bimmfmydbmooarobilsq.supabase.co", SUPABASE_PUBLISHABLE_KEY: "test", EXECUTIVE_OWNER_EMAILS: "owner@example.com", RESEARCH_BUCKET: { list: async () => ({ objects: [], truncated: false }) } };
const req = (path, init = {}) => new Request("https://worker.test" + path, init);

test("health carries release, configured booleans, release header", async () => {
  const res = await worker.fetch(req("/health"), env);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("x-executive-worker-release"), "2026.12.17-2");
  const body = await res.json();
  assert.equal(body.release, "2026.12.17-2");
  assert.equal(body.configured.storage, true);
  assert.equal(body.configured.github_token, false);
  assert.equal(body.configured.agent_access, false);
});

test("health POST is 405 with Allow and structured code", async () => {
  const res = await worker.fetch(req("/health", { method: "POST" }), env);
  assert.equal(res.status, 405);
  assert.equal(res.headers.get("allow"), "GET, HEAD");
  assert.equal((await res.json()).code, "method_not_allowed");
});

test("unknown route 404 carries not_found code", async () => {
  const res = await worker.fetch(req("/nope"), env);
  assert.equal(res.status, 404);
  assert.equal((await res.json()).code, "not_found");
});

test("unauthenticated agent route is 401 unauthorized code", async () => {
  const res = await worker.fetch(req("/v1/agent/research", { method: "POST", body: "{}" }), env);
  assert.equal(res.status, 401);
  assert.equal((await res.json()).code, "unauthorized");
});

test("MCP oversized body is 413, invalid JSON is parse error", async () => {
  const big = await worker.fetch(req("/mcp", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping", pad: "x".repeat(330 * 1024) }) }), env);
  assert.equal(big.status, 413);
  const bad = await worker.fetch(req("/mcp", { method: "POST", body: "not json" }), env);
  assert.equal((await bad.json()).error.code, -32700);
});

test("MCP ping still works", async () => {
  const res = await worker.fetch(req("/mcp", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 7, method: "ping" }) }), env);
  assert.equal(res.status, 200);
  assert.equal((await res.json()).id, 7);
});

test("deadline health enriched; POST 405; unknown 404 code", async () => {
  const denv = { SUPABASE_URL: "https://bimmfmydbmooarobilsq.supabase.co", EXECUTIVE_SCHEDULER_TOKEN: "x".repeat(40), SUPABASE_PUBLISHABLE_KEY: "test" };
  const res = await deadline.fetch(req("/health"), denv);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.release, "2026.12.17-2");
  assert.equal(body.configured.scheduler_token, true);
  assert.equal(body.schedule, "*/30 * * * *");
  const post = await deadline.fetch(req("/health", { method: "POST" }), denv);
  assert.equal(post.status, 405);
  assert.equal(post.headers.get("allow"), "GET, HEAD");
  const nf = await deadline.fetch(req("/nope"), denv);
  assert.equal((await nf.json()).code, "not_found");
});
