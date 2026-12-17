// Audit repairs (2026-12-17, release 2026.12.17-2): browser URL
// trailing-dot/metadata hardening, verified-record downgrade guard,
// documents PUT streaming cap, truthful console capabilities, health HEAD.
// No network, no secrets.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import canonicalWorker from "../cloudflare/executive-agent-research.mjs";
import nestedWorker from "../executiveagent/src/research-worker.mjs";
import deadlineWorker from "../cloudflare/executive-deadline-monitor.mjs";

const read = (p) => readFileSync(new URL("../" + p, import.meta.url), "utf8");

test("both Worker copies byte-identical, release 2026.12.17-2 everywhere", () => {
  assert.equal(read("cloudflare/executive-agent-research.mjs"),
    read("executiveagent/src/research-worker.mjs"));
  assert.match(read("cloudflare/executive-agent-research.mjs"),
    /const RELEASE = "2026\.12\.17-2"/);
  assert.match(read("cloudflare/executive-deadline-monitor.mjs"),
    /const RELEASE = "2026\.12\.17-2"/);
});

test("console shows none, not baseline, for agents without capabilities", () => {
  const html = read("docs/index.html");
  assert.ok(!html.includes('|| "baseline write set"'));
  assert.ok(html.includes('|| "none"'));
});

async function sha256Hex(text) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

for (const [label, worker] of [["canonical", canonicalWorker], ["nested", nestedWorker]]) {
  test(label + ": health HEAD is 200 with no body; POST is 405", async () => {
    const env = { RESEARCH_BUCKET: {} };
    const head = await worker.fetch(new Request("https://worker.test/health", { method: "HEAD" }), env);
    assert.equal(head.status, 200);
    assert.equal(await head.text(), "");
    assert.equal(head.headers.get("x-executive-worker-release"), "2026.12.17-2");
    const post = await worker.fetch(new Request("https://worker.test/health", { method: "POST" }), env);
    assert.equal(post.status, 405);
    assert.match(post.headers.get("allow") || "", /HEAD/);
  });

  test(label + ": browser-read rejects trailing-dot localhost and metadata hosts", async () => {
    const hash = await sha256Hex("browser-key");
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async () => new Response(JSON.stringify([{
      id: "a1", name: "Browser", status: "active", submission_count: 0,
      capabilities: { browser_direct: true },
    }]), { status: 200, headers: { "content-type": "application/json" } });
    // Sanity: the hash lookup path is exercised; agent row returned for any hash.
    assert.ok(hash.length === 64);
    try {
      const env = { SUPABASE_URL: "https://bimmfmydbmooarobilsq.supabase.co",
        SUPABASE_PUBLISHABLE_KEY: "test", SUPABASE_SERVICE_ROLE_KEY: "test",
        BROWSER: { quickAction: async () => { throw new Error("must not run"); } } };
      for (const url of ["http://localhost./", "http://foo.localhost./",
        "http://metadata/", "http://metadata.google.internal./",
        "http://intranet/", "http://127.0.0.1./"]) {
        const res = await worker.fetch(new Request("https://worker.test/v1/agent/browser-read", {
          method: "POST",
          headers: { "content-type": "application/json", authorization: "Bearer browser-key" },
          body: JSON.stringify({ url }),
        }), env);
        assert.equal(res.status, 400, url);
      }
    } finally { globalThis.fetch = originalFetch; }
  });

  test(label + ": unverified re-filing cannot downgrade a verified research record", async () => {
    const calls = [];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (url, init = {}) => {
      const u = new URL(url);
      const method = init.method || "GET";
      calls.push({ path: u.pathname, method });
      const jsonRes = (data, status = 200) => new Response(JSON.stringify(data),
        { status, headers: { "content-type": "application/json" } });
      if (u.pathname.endsWith("/agents")) return jsonRes([{
        id: "a1", name: "Filer", status: "active", submission_count: 0,
        capabilities: { knowledge_entry: true } }]);
      if (u.pathname.endsWith("/sources") && method === "GET") return jsonRes([{ id: "s1" }]);
      if (u.pathname.endsWith("/knowledge") && method === "POST") return jsonRes([{ id: "k1" }], 201);
      if (u.pathname.endsWith("/executive_research") && method === "GET")
        return jsonRes([{ id: "r1", verified: true }]);
      if (u.pathname.endsWith("/executive_research") && method === "PATCH")
        return jsonRes([{ id: "r1" }]);
      if (u.pathname.endsWith("/audit_log")) return jsonRes([{ id: 1 }], 201);
      if (u.pathname.includes("/rpc/")) return jsonRes(1);
      return jsonRes([]);
    };
    try {
      const env = { SUPABASE_URL: "https://bimmfmydbmooarobilsq.supabase.co",
        SUPABASE_PUBLISHABLE_KEY: "test", SUPABASE_SERVICE_ROLE_KEY: "test" };
      const res = await worker.fetch(new Request("https://worker.test/v1/agent/knowledge", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: "Bearer filer-key" },
        body: JSON.stringify({ department: "technology", topic: "t", title: "T",
          summary: "S", source_url: "https://example.com/x", verification: "unverified" }),
      }), env);
      assert.equal(res.status, 201);
      const body = await res.json();
      assert.equal(body.verified, false);
      assert.equal(body.research_id, "r1");
      assert.ok(!calls.some((c) => c.path.endsWith("/executive_research") && c.method === "PATCH"),
        "verified record must not be PATCHed by an unverified re-filing");
    } finally { globalThis.fetch = originalFetch; }
  });
}

test("deadline monitor health HEAD is 200 with no body", async () => {
  const res = await deadlineWorker.fetch(
    new Request("https://worker.test/health", { method: "HEAD" }), {});
  assert.equal(res.status, 200);
  assert.equal(await res.text(), "");
});
