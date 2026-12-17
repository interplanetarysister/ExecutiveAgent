// Write-capability repairs (2026-12-17, release 2026.12.17-1): baseline
// write grant for all agents (migration step 29), capability-filtered
// MCP tools/list, new-agent default in console + column default.
// No network, no secrets.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import canonicalWorker from "../cloudflare/executive-agent-research.mjs";
import nestedWorker from "../executiveagent/src/research-worker.mjs";

const read = (p) => readFileSync(new URL("../" + p, import.meta.url), "utf8");
const BASELINE = ["knowledge_entry", "research_submission", "browser_direct",
  "browser_request", "memory", "application_submissions"];
const ROLES = ["executive", "reach", "link", "pulse", "discover", "echo",
  "forge", "nexus", "orbit", "polaris", "story"];

test("both Worker copies are byte-identical and carry the new release", () => {
  assert.equal(read("cloudflare/executive-agent-research.mjs"),
    read("executiveagent/src/research-worker.mjs"));
  assert.match(read("cloudflare/executive-agent-research.mjs"),
    /const RELEASE = "2026\.12\.17-1"/);
  assert.match(read("cloudflare/executive-deadline-monitor.mjs"),
    /const RELEASE = "2026\.12\.17-1"/);
});

test("step 29 grants the baseline to all 11 roles, merge-preserve, new default", () => {
  const sql = read("supabase/migrations/20261217_agent_write_capabilities.sql");
  for (const flag of BASELINE) assert.ok(sql.includes(`"${flag}":true`), flag);
  for (const role of ROLES) assert.ok(sql.includes(`'${role}'`), role);
  assert.match(sql, /capabilities = coalesce\(capabilities, '\{\}'::jsonb\)\s*\|\|/);
  assert.match(sql, /alter column capabilities set default/);
  assert.match(sql, /host = 'cloudflare'/);
  assert.match(sql, /status = 'active'/);
  // Manifest copies stay in sync.
  for (const manifest of ["supabase/MIGRATIONS.md", "supabase/rebuild.sh",
    "tests/helpers/pglite.mjs"]) {
    assert.ok(read(manifest).includes("20261217_agent_write_capabilities.sql"), manifest);
  }
});

test("console registration starts new agents with the baseline write set", () => {
  const html = read("docs/index.html");
  for (const flag of BASELINE) assert.ok(html.includes(flag + ": true"), flag);
  assert.match(html, /host: "cloudflare", status: "active"/);
  assert.ok(html.includes("write capabilities"), "registry shows capabilities");
});

async function sha256Hex(text) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

for (const [label, worker] of [["canonical", canonicalWorker], ["nested", nestedWorker]]) {
  test(label + ": tools/list advertises only tools the agent can use", async () => {
    const full = Object.fromEntries(BASELINE.map((f) => [f, true]));
    const agents = {
      [await sha256Hex("full-key")]: { id: "a1", name: "Full", status: "active", submission_count: 0, capabilities: full },
      [await sha256Hex("link-key")]: { id: "a2", name: "Link", status: "active", submission_count: 0,
        capabilities: { browser_direct: true, browser_request: true, knowledge_entry: true } },
    };
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (url) => {
      const u = new URL(url);
      const hash = decodeURIComponent((u.searchParams.get("api_key_hash") || "").replace(/^eq\./, ""));
      const agent = agents[hash];
      return new Response(JSON.stringify(agent ? [agent] : []),
        { status: 200, headers: { "content-type": "application/json" } });
    };
    try {
      const env = { SUPABASE_URL: "https://bimmfmydbmooarobilsq.supabase.co",
        SUPABASE_PUBLISHABLE_KEY: "test", SUPABASE_SERVICE_ROLE_KEY: "test" };
      const list = async (key) => {
        const res = await worker.fetch(new Request("https://worker.test/mcp", {
          method: "POST",
          headers: { "content-type": "application/json", authorization: "Bearer " + key },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
        }), env);
        assert.equal(res.status, 200);
        return (await res.json()).result.tools.map((t) => t.name);
      };
      const fullTools = await list("full-key");
      for (const tool of ["file_knowledge", "submit_research", "browser_read",
        "browser_screenshot", "request_browser", "browser_task_status",
        "add_memory_entry", "record_application_submission"]) {
        assert.ok(fullTools.includes(tool), "full agent sees " + tool);
      }
      assert.equal(fullTools.length, 13, "full agent sees every agent tool");
      const linkTools = await list("link-key");
      assert.ok(linkTools.includes("file_knowledge"));
      assert.ok(linkTools.includes("browser_task_status"), "ungated tool always listed");
      for (const tool of ["submit_research", "add_memory_entry",
        "record_application_submission"]) {
        assert.ok(!linkTools.includes(tool), "ungranted tool hidden: " + tool);
      }
      // Signed-out tools/list stays 401 fail-closed.
      const anon = await worker.fetch(new Request("https://worker.test/mcp", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      }), env);
      assert.equal(anon.status, 401);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
}
