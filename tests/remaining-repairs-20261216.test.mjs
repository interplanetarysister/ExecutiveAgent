// Remaining-repairs tests (2026-12-16, release 2026.12.16-2):
//   1. browser-budget atomic reserve/settle RPC path
//   2. capability gates on research/knowledge filing + server-derived
//      owner_id (client-supplied owner_id never honoured)
//   3. partial-write idempotency (idempotency_key resume/replay,
//      rollback without a key)
//   4. heuristic-verifier certification cap (also in phase2.test.mjs)
//   5. documents DELETE existed flag
// Runs locally with no network and no secrets: PostgREST (including
// the step-27 RPCs) is stubbed at globalThis.fetch. Both Worker
// copies, byte-identical by repo rule.
import test from "node:test";
import assert from "node:assert/strict";
import canonicalWorker from "../cloudflare/executive-agent-research.mjs";
import nestedWorker from "../executiveagent/src/research-worker.mjs";

const SUPABASE_URL = "https://bimmfmydbmooarobilsq.supabase.co";
const TODAY = new Date().toISOString().slice(0, 10);

async function sha256Hex(text) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, "0")).join("");
}
const FULL_KEY = "full-secret-key";
const KNOW_ONLY_KEY = "know-only-secret-key";
const NOFLAG_KEY = "noflag-secret-key";
const FULL_HASH = await sha256Hex(FULL_KEY);
const KNOW_ONLY_HASH = await sha256Hex(KNOW_ONLY_KEY);
const NOFLAG_HASH = await sha256Hex(NOFLAG_KEY);

const USERS = {
  "owner-token": { id: "user-owner", email: "owner@example.com", email_confirmed_at: "2026-01-01T00:00:00Z" },
};

function seedDb() {
  return {
    agents: [
      { id: "agent-full", name: "Full Agent", status: "active", submission_count: 10, api_key_hash: FULL_HASH,
        capabilities: { knowledge_entry: true, research_submission: true, memory: true, browser_direct: true, browser_request: true } },
      { id: "agent-know", name: "Knowledge Only", status: "active", submission_count: 0, api_key_hash: KNOW_ONLY_HASH,
        capabilities: { knowledge_entry: true } },
      { id: "agent-noflag", name: "No Flags", status: "active", submission_count: 0, api_key_hash: NOFLAG_HASH,
        capabilities: {} },
    ],
    research_entries: [], research_sources: [], sources: [], knowledge: [],
    executive_research: [], audit_log: [], agent_memory_entries: [],
    browser_tasks: [], browser_usage_daily: [],
    noOwner: false, failResearchSources: false, failExecutiveResearchInsert: false, failBrowserTasks: false,
  };
}

function fakeFetch(db) {
  let seq = 0;
  const jsonRes = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
  return async (url, init = {}) => {
    const u = new URL(url);
    const token = String(init.headers?.authorization || "").replace(/^Bearer\s+/i, "");
    if (u.origin === SUPABASE_URL && u.pathname === "/auth/v1/user") {
      const user = USERS[token];
      if (!user) return jsonRes({ error: "invalid" }, 401);
      return jsonRes(user);
    }
    if (u.origin === SUPABASE_URL && u.pathname === "/rest/v1/executive_memberships") {
      if (u.searchParams.get("role") === "eq.owner") return jsonRes(db.noOwner ? [] : [{ user_id: "user-owner" }]);
      return jsonRes([{ role: "owner", active: true }]);
    }
    if (u.origin === SUPABASE_URL && u.pathname.startsWith("/rest/v1/rpc/")) {
      const fn = u.pathname.slice("/rest/v1/rpc/".length);
      const args = JSON.parse(init.body);
      if (fn === "reserve_browser_budget") {
        let row = db.browser_usage_daily.find(r => r.usage_date === args.p_usage_date);
        if (!row) {
          if (args.p_reserve_seconds > args.p_cap_seconds) return jsonRes([{ reserved: false, browser_seconds: 0, calls: 0 }]);
          row = { usage_date: args.p_usage_date, browser_seconds: args.p_reserve_seconds, calls: 1 };
          db.browser_usage_daily.push(row);
          return jsonRes([{ reserved: true, browser_seconds: row.browser_seconds, calls: row.calls }]);
        }
        if (row.browser_seconds + args.p_reserve_seconds > args.p_cap_seconds) {
          return jsonRes([{ reserved: false, browser_seconds: row.browser_seconds, calls: row.calls }]);
        }
        row.browser_seconds += args.p_reserve_seconds; row.calls += 1;
        return jsonRes([{ reserved: true, browser_seconds: row.browser_seconds, calls: row.calls }]);
      }
      if (fn === "settle_browser_budget") {
        let row = db.browser_usage_daily.find(r => r.usage_date === args.p_usage_date);
        if (!row) { row = { usage_date: args.p_usage_date, browser_seconds: Math.max(0, args.p_delta_seconds), calls: 1 }; db.browser_usage_daily.push(row); }
        else row.browser_seconds = Math.max(0, row.browser_seconds + args.p_delta_seconds);
        return jsonRes([{ browser_seconds: row.browser_seconds, calls: row.calls }]);
      }
      if (fn === "increment_agent_submissions") {
        const agent = db.agents.find(a => a.id === args.p_agent_id);
        if (!agent) return jsonRes(null);
        agent.submission_count += 1; agent.last_submission_at = new Date().toISOString();
        return jsonRes(agent.submission_count);
      }
      return jsonRes({ message: "unknown rpc" }, 404);
    }
    if (u.origin === SUPABASE_URL && u.pathname.startsWith("/rest/v1/")) {
      const table = u.pathname.slice("/rest/v1/".length);
      const rows = db[table];
      if (!rows) return jsonRes({ message: "unknown table" }, 404);
      const method = init.method || "GET";
      if (db.failResearchSources && table === "research_sources" && method === "POST") return jsonRes({ message: "boom" }, 500);
      if (db.failExecutiveResearchInsert && table === "executive_research" && method === "POST") return jsonRes({ message: "boom" }, 500);
      if (db.failBrowserTasks && table === "browser_tasks" && method === "POST") return jsonRes({ message: "boom" }, 500);
      const filters = [...u.searchParams.entries()]
        .filter(([k]) => !["select", "order", "limit", "offset", "on_conflict"].includes(k));
      const match = (row) => filters.every(([k, v]) => {
        if (v.startsWith("in.(")) return v.slice(4, -1).split(",").includes(String(row[k]));
        return String(row[k]) === v.replace(/^eq\./, "");
      });
      if (method === "GET") return jsonRes(rows.filter(match).map(r => ({ ...r })));
      if (method === "POST") {
        const payload = JSON.parse(init.body);
        const list = Array.isArray(payload) ? payload : [payload];
        // Partial unique (agent, idempotency_key) from step 27.
        for (const p of list) {
          if (p.idempotency_key && rows.some(r => r.idempotency_key === p.idempotency_key
              && (r.agent_id === p.agent_id || r.created_by_agent_id === p.created_by_agent_id))) {
            return jsonRes({ message: "duplicate key" }, 409);
          }
        }
        const inserted = list.map(p => {
          const row = { id: "row-" + (++seq), created_at: new Date().toISOString(), ...p };
          rows.push(row);
          return { ...row };
        });
        return jsonRes(inserted, 201);
      }
      if (method === "PATCH") {
        const patch = JSON.parse(init.body);
        const updated = [];
        for (const row of rows) if (match(row)) { Object.assign(row, patch); updated.push({ ...row }); }
        return jsonRes(updated);
      }
      if (method === "DELETE") {
        db[table] = rows.filter(r => !match(r));
        return new Response(null, { status: 204 });
      }
      return jsonRes({ message: "method not supported by fake" }, 405);
    }
    throw new Error("Unexpected fetch in tests: " + u.href);
  };
}

function fakeBucket() {
  const store = new Map();
  return {
    store,
    async list({ prefix, limit }) {
      const objects = [...store.entries()].filter(([k]) => k.startsWith(prefix)).slice(0, limit)
        .map(([key, v]) => ({ key, size: v.data.byteLength, uploaded: new Date() }));
      return { objects, truncated: false };
    },
    async put(key, data, opts) { store.set(key, { data: new Uint8Array(data), contentType: opts?.httpMetadata?.contentType }); },
    async get(key) { const v = store.get(key); return v ? { body: v.data, httpMetadata: { contentType: v.contentType } } : null; },
    async head(key) { const v = store.get(key); return v ? { size: v.data.byteLength } : null; },
    async delete(key) { store.delete(key); },
  };
}

function makeEnv(extra = {}) {
  return {
    SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY: "test-publishable-key",
    SUPABASE_SERVICE_ROLE_KEY: "test-service-role-key",
    EXECUTIVE_OWNER_EMAILS: "owner@example.com",
    BROWSER: { async quickAction() { return { ok: true, text: async () => JSON.stringify({ success: true, result: "# Hi", meta: { status: 200 } }) }; } },
    RESEARCH_BUCKET: fakeBucket(),
    ...extra,
  };
}

function req(path, { method = "POST", key, token, body } = {}) {
  const headers = { "content-type": "application/json" };
  if (key) headers.authorization = "Bearer " + key;
  if (token) headers.authorization = "Bearer " + token;
  return new Request("https://worker.test" + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
}

const FINDING = { department: "technology", topic: "t", title: "Finding", summary: "Summary.",
  source_url: "https://example.com/source", source_name: "Example" };
const ENTRY = { title: "Entry", topic: "markets", domain: "industry", summary: "Claim",
  sources: [{ title: "S1", url: "https://example.com/1" }, { title: "S2", url: "https://example.com/2" }] };

function suite(name, worker) {
  const call = async (request, env, db) => {
    const realFetch = globalThis.fetch;
    globalThis.fetch = fakeFetch(db);
    try { return await worker.fetch(request, env); }
    finally { globalThis.fetch = realFetch; }
  };

  test(name + ": capability gates — research and knowledge filing require their flags", async () => {
    const db = seedDb(); const env = makeEnv();
    const noResearch = await call(req("/v1/agent/research", { key: KNOW_ONLY_KEY, body: ENTRY }), env, db);
    assert.equal(noResearch.status, 403);
    assert.match((await noResearch.json()).error, /research_submission/);
    const noKnowledge = await call(req("/v1/agent/knowledge", { key: NOFLAG_KEY, body: FINDING }), env, db);
    assert.equal(noKnowledge.status, 403);
    assert.match((await noKnowledge.json()).error, /knowledge_entry/);
    const noResearch2 = await call(req("/v1/agent/research", { key: NOFLAG_KEY, body: ENTRY }), env, db);
    assert.equal(noResearch2.status, 403);
    assert.equal(db.research_entries.length, 0);
    assert.equal(db.knowledge.length, 0);
    // The knowledge-only agent can still file knowledge.
    const ok = await call(req("/v1/agent/knowledge", { key: KNOW_ONLY_KEY, body: FINDING }), env, db);
    assert.equal(ok.status, 201);
  });

  test(name + ": client-supplied owner_id is never honoured; owner is derived", async () => {
    const db = seedDb(); const env = makeEnv();
    const res = await call(req("/v1/agent/research", { key: FULL_KEY,
      body: { ...ENTRY, owner_id: "99999999-9999-4999-8999-999999999999" } }), env, db);
    assert.equal(res.status, 201);
    const body = await res.json();
    assert.equal(body.owner_id, "user-owner");
    assert.equal(db.research_entries[0].owner_id, "user-owner");
    assert.ok(db.research_sources.every(s => s.owner_id === "user-owner"));
  });

  test(name + ": private growth filing requires a real owner and the right specialist scope", async () => {
    const db = seedDb();
    db.agents[0].capabilities.ifund_marketing_only = true;
    const send = (topic, key = FULL_KEY) => call(req("/v1/agent/research", {
      key, body: { ...ENTRY, topic, idempotency_key: "growth-key-20261217" }
    }), makeEnv(), db);
    assert.equal((await send("ifund-funding-scout")).status, 403);
    assert.equal((await send("general-research")).status, 403);
    db.noOwner = true;
    assert.equal((await send("ifund-marketing-progress")).status, 409);
    assert.equal(db.research_entries.length, 0);
    db.noOwner = false;
    assert.equal((await send(" ifund-marketing-progress ")).status, 201);
    assert.equal((await send("ifund-marketing-progress")).status, 200);
    delete db.agents[0].capabilities.ifund_marketing_only;
    assert.equal((await send("ifund-funding-scout")).status, 409);
    assert.equal((await send("general-research")).status, 409);
    assert.equal(db.research_entries.length, 1);
    assert.equal(db.research_entries[0].owner_id, "user-owner");
  });

  test(name + ": research idempotency — replay does not duplicate or double-count", async () => {
    const db = seedDb(); const env = makeEnv();
    const payload = { ...ENTRY, idempotency_key: "entry-key-0001" };
    const first = await call(req("/v1/agent/research", { key: FULL_KEY, body: payload }), env, db);
    assert.equal(first.status, 201);
    const firstBody = await first.json();
    assert.equal(firstBody.idempotent_replay, false);
    assert.equal(firstBody.submission_count, 11);
    const second = await call(req("/v1/agent/research", { key: FULL_KEY, body: payload }), env, db);
    assert.equal(second.status, 200);
    const secondBody = await second.json();
    assert.equal(secondBody.id, firstBody.id);
    assert.equal(secondBody.idempotent_replay, true);
    assert.equal(db.research_entries.length, 1);
    assert.equal(db.research_sources.length, 2);
    assert.equal(db.agents[0].submission_count, 11, "counter bumped once");
  });

  test(name + ": research partial write resumes with key, rolls back without", async () => {
    const db = seedDb(); const env = makeEnv();
    db.failResearchSources = true;
    const payload = { ...ENTRY, idempotency_key: "entry-key-0002" };
    const failed = await call(req("/v1/agent/research", { key: FULL_KEY, body: payload }), env, db);
    assert.equal(failed.status, 502);
    const failedBody = await failed.json();
    assert.equal(failedBody.partial, true);
    assert.ok(failedBody.entry_id);
    assert.equal(db.research_entries.length, 1, "entry kept for resume");
    assert.equal(db.research_sources.length, 0);
    db.failResearchSources = false;
    const resumed = await call(req("/v1/agent/research", { key: FULL_KEY, body: payload }), env, db);
    assert.equal(resumed.status, 201);
    const resumedBody = await resumed.json();
    assert.equal(resumedBody.id, failedBody.entry_id);
    assert.equal(resumedBody.resumed, true);
    assert.equal(db.research_entries.length, 1);
    assert.equal(db.research_sources.length, 2);

    const db2 = seedDb();
    db2.failResearchSources = true;
    const noKey = await call(req("/v1/agent/research", { key: FULL_KEY, body: ENTRY }), env, db2);
    assert.equal(noKey.status, 502);
    assert.equal((await noKey.json()).rolled_back, true);
    assert.equal(db2.research_entries.length, 0, "entry rolled back without a key");
  });

  test(name + ": knowledge idempotency — replay reuses rows, no double count/audit", async () => {
    const db = seedDb(); const env = makeEnv();
    const payload = { ...FINDING, idempotency_key: "know-key-0001" };
    const first = await call(req("/v1/agent/knowledge", { key: FULL_KEY, body: payload }), env, db);
    assert.equal(first.status, 201);
    const firstBody = await first.json();
    assert.equal(db.knowledge[0].agent_id, "agent-full");
    const second = await call(req("/v1/agent/knowledge", { key: FULL_KEY, body: payload }), env, db);
    assert.equal(second.status, 200);
    const secondBody = await second.json();
    assert.equal(secondBody.knowledge_id, firstBody.knowledge_id);
    assert.equal(secondBody.research_id, firstBody.research_id);
    assert.equal(secondBody.idempotent_replay, true);
    assert.equal(db.knowledge.length, 1);
    assert.equal(db.executive_research.length, 1);
    assert.equal(db.audit_log.length, 1, "audit written once");
    assert.equal(db.agents[0].submission_count, 11, "counter bumped once");
  });

  test(name + ": knowledge partial write rolls back without a key", async () => {
    const db = seedDb(); const env = makeEnv();
    db.failExecutiveResearchInsert = true;
    const res = await call(req("/v1/agent/knowledge", { key: FULL_KEY, body: FINDING }), env, db);
    assert.equal(res.status, 502);
    const body = await res.json();
    assert.equal(body.partial, true);
    assert.equal(body.rolled_back, true);
    assert.equal(db.knowledge.length, 0, "knowledge row rolled back");
    assert.equal(db.sources.length, 1, "deduped source row stays for reuse");
  });

  test(name + ": memory idempotency — replay returns the original entry", async () => {
    const db = seedDb(); const env = makeEnv();
    const payload = { kind: "fact", title: "A fact", idempotency_key: "mem-key-0001" };
    const first = await call(req("/v1/agent/memory", { key: FULL_KEY, body: payload }), env, db);
    assert.equal(first.status, 201);
    const second = await call(req("/v1/agent/memory", { key: FULL_KEY, body: payload }), env, db);
    assert.equal(second.status, 200);
    assert.equal((await second.json()).idempotent_replay, true);
    assert.equal(db.agent_memory_entries.length, 1);
    const bad = await call(req("/v1/agent/memory", { key: FULL_KEY, body: { kind: "fact", title: "x", idempotency_key: "short" } }), env, db);
    assert.equal(bad.status, 400);
  });

  test(name + ": browser budget reserve/settle — actual seconds, cap refusal, release", async () => {
    const db = seedDb(); const env = makeEnv();
    const res = await call(req("/v1/agent/browser-read", { key: FULL_KEY, body: { url: "https://example.com/" } }), env, db);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.budget_reserved, true);
    assert.equal(body.daily_seconds_used, 1, "settled to actual, not the 30s reserve");
    assert.equal(db.browser_usage_daily[0].browser_seconds, 1);
    assert.equal(db.browser_usage_daily[0].calls, 1);

    const spent = seedDb();
    spent.browser_usage_daily.push({ usage_date: TODAY, browser_seconds: 470, calls: 9 });
    const over = await call(req("/v1/agent/browser-read", { key: FULL_KEY, body: { url: "https://example.com/" } }), env, spent);
    assert.equal(over.status, 429);
    assert.equal((await over.json()).daily_seconds_used, 470);
    assert.equal(spent.browser_usage_daily[0].browser_seconds, 470, "refused reserve adds nothing");
    assert.equal(spent.browser_tasks.length, 0);

    const noTask = seedDb();
    noTask.failBrowserTasks = true;
    const failed = await call(req("/v1/agent/browser-read", { key: FULL_KEY, body: { url: "https://example.com/" } }), env, noTask);
    assert.equal(failed.status, 502);
    assert.equal(noTask.browser_usage_daily[0].browser_seconds, 0, "reservation released when the task cannot be recorded");
  });

  test(name + ": documents DELETE reports existed honestly", async () => {
    const db = seedDb(); const env = makeEnv();
    // PUT with a raw body needs its own request shape:
    const putReq = new Request("https://worker.test/v1/documents/a.txt", {
      method: "PUT", headers: { authorization: "Bearer owner-token", "content-type": "text/plain" }, body: "hello" });
    assert.equal((await call(putReq, env, db)).status, 201);
    const del = await call(req("/v1/documents/a.txt", { method: "DELETE", token: "owner-token" }), env, db);
    assert.equal(del.status, 200);
    assert.deepEqual(await del.json(), { deleted: true, existed: true, name: "a.txt" });
    const again = await call(req("/v1/documents/a.txt", { method: "DELETE", token: "owner-token" }), env, db);
    assert.equal(again.status, 200);
    assert.deepEqual(await again.json(), { deleted: false, existed: false, name: "a.txt" });
  });
}

suite("canonical worker remaining-repairs", canonicalWorker);
suite("nested worker remaining-repairs", nestedWorker);
