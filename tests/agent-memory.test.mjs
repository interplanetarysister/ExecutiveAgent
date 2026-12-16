
// Agent memory deck tests: POST /v1/agent/memory[/list|/search], the MCP
// memory tools, and chat recall — the agent half of
// executive.agent_memory_entries (the owner half is the deck page; RLS is
// covered in tests/migrations.test.mjs).
//
// Runs locally with no network and no secrets: PostgREST/Auth are stubbed
// at globalThis.fetch with an in-memory table store, Workers AI is a fake
// binding. The suite runs against BOTH Worker copies, which the repo
// requires to stay byte-identical.
import test from "node:test";
import assert from "node:assert/strict";
import canonicalWorker from "../cloudflare/executive-agent-research.mjs";
import nestedWorker from "../executiveagent/src/research-worker.mjs";

const SUPABASE_URL = "https://bimmfmydbmooarobilsq.supabase.co";

const USERS = {
  "owner-token": { id: "user-owner", email: "owner@example.com", email_confirmed_at: "2026-01-01T00:00:00Z" },
};
const MEMBERSHIPS = { "owner-token": [{ role: "owner", active: true }] };

async function sha256Hex(text) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
const AGENT_KEY = "michelle-secret-key";       // active, memory capability
const PLAIN_KEY = "plain-secret-key";          // active, no memory capability
const PAUSED_KEY = "paused-secret-key";        // paused, memory capability
const AGENT_HASH = await sha256Hex(AGENT_KEY);
const PLAIN_HASH = await sha256Hex(PLAIN_KEY);
const PAUSED_HASH = await sha256Hex(PAUSED_KEY);

function seedDb() {
  return {
    agents: [
      { id: "agent-michelle", name: "Michelle Rogers — Executive Agent", status: "active",
        submission_count: 5, api_key_hash: AGENT_HASH,
        capabilities: { knowledge_entry: true, research_submission: true, memory: true },
        system_prompt: "You are the Executive Agent.", model: "@cf/meta/llama-3.1-8b-fast-v2",
        temperature: 0.7, max_tokens: 512, max_messages: 20, is_active: true },
      { id: "agent-plain", name: "Plain Agent", status: "active", submission_count: 0,
        api_key_hash: PLAIN_HASH, capabilities: { knowledge_entry: true } },
      { id: "agent-paused", name: "Paused", status: "paused", submission_count: 0,
        api_key_hash: PAUSED_HASH, capabilities: { memory: true } },
    ],
    agent_memory_entries: [
      { id: "mem-1", kind: "decision", title: "Launch freeze starts 7 Nov",
        detail: "No new features merge after this date.", source: "Mikki",
        created_by: "user-owner", created_by_agent_id: null, created_via: "owner_deck",
        created_at: "2026-12-01T10:00:00Z", updated_at: "2026-12-01T10:00:00Z" },
      { id: "mem-2", kind: "number", title: "Trial conversion is 8.4%",
        detail: "Up from 6.1% last quarter.", source: "analytics",
        created_by: null, created_by_agent_id: "agent-michelle", created_via: "agent_mcp",
        created_at: "2026-12-03T10:00:00Z", updated_at: "2026-12-03T10:00:00Z" },
      { id: "mem-3", kind: "person", title: "Dana owns the launch email",
        detail: "Copy due Friday.", source: "Slack",
        created_by: "user-owner", created_by_agent_id: null, created_via: "owner_deck",
        created_at: "2026-12-02T10:00:00Z", updated_at: "2026-12-02T10:00:00Z" },
    ],
    audit_log: [],
  };
}

// In-memory PostgREST stand-in: eq. filters, or=(col.ilike.*pat*,...)
// substring search, order=created_at.desc, limit, POST insert, PATCH.
function fakeFetch(db) {
  let seq = 0;
  const jsonRes = (data, status = 200) =>
    new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
  return async (url, init = {}) => {
    const u = new URL(url);
    const token = String(init.headers?.authorization || "").replace(/^Bearer\s+/i, "");
    if (u.origin === SUPABASE_URL && u.pathname === "/auth/v1/user") {
      const user = USERS[token];
      return user ? jsonRes(user) : jsonRes({ error: "invalid" }, 401);
    }
    if (u.origin === SUPABASE_URL && u.pathname === "/rest/v1/executive_memberships") {
      return jsonRes(MEMBERSHIPS[token] ?? []);
    }
    if (u.origin === SUPABASE_URL && u.pathname.startsWith("/rest/v1/")) {
      const table = u.pathname.slice("/rest/v1/".length);
      const rows = db[table];
      if (!rows) return jsonRes({ message: "unknown table" }, 404);
      const method = init.method || "GET";
      if (method === "GET") {
        let out = rows.slice();
        for (const [key, value] of u.searchParams.entries()) {
          if (["select", "order", "limit", "offset"].includes(key)) continue;
          if (key === "or") {
            const clauses = [...value.matchAll(/(\w+)\.ilike\.\*([^*]*)\*/g)]
              .map((m) => [m[1], decodeURIComponent(m[2]).toLowerCase()]);
            out = out.filter((row) =>
              clauses.some(([col, pat]) => String(row[col] ?? "").toLowerCase().includes(pat)));
          } else if (value.startsWith("eq.")) {
            const want = value.slice(3);
            out = out.filter((row) => String(row[key]) === want);
          }
        }
        if (u.searchParams.get("order") === "created_at.desc") {
          out.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
        }
        const limit = Number(u.searchParams.get("limit"));
        if (Number.isFinite(limit) && limit > 0) out = out.slice(0, limit);
        return jsonRes(out.map((r) => ({ ...r })));
      }
      if (method === "POST") {
        const payload = JSON.parse(init.body);
        const inserted = (Array.isArray(payload) ? payload : [payload]).map((p) => {
          const row = { id: "row-" + (++seq), created_at: new Date().toISOString(), ...p };
          rows.push(row);
          return { ...row };
        });
        return jsonRes(inserted, 201);
      }
      if (method === "PATCH") {
        const patch = JSON.parse(init.body);
        const filters = [...u.searchParams.entries()]
          .filter(([k]) => !["select", "order", "limit", "offset"].includes(k))
          .map(([k, v]) => [k, v.replace(/^eq\./, "")]);
        for (const row of rows) {
          if (filters.every(([k, v]) => String(row[k]) === v)) Object.assign(row, patch);
        }
        return new Response(null, { status: 204 });
      }
      return jsonRes({ message: "method not supported by fake" }, 405);
    }
    throw new Error("Unexpected fetch in tests: " + u.href);
  };
}

function makeEnv(extra = {}) {
  return {
    SUPABASE_URL,
    SUPABASE_PUBLISHABLE_KEY: "test-publishable-key",
    SUPABASE_SERVICE_ROLE_KEY: "test-service-role-key",
    EXECUTIVE_OWNER_EMAILS: "owner@example.com",
    ...extra,
  };
}

function req(path, { method = "POST", key, token, body } = {}) {
  const headers = { "content-type": "application/json" };
  if (key || token) headers.authorization = "Bearer " + (key || token);
  return new Request("https://worker.test" + path, {
    method, headers, body: body === undefined ? undefined : JSON.stringify(body),
  });
}

const ENTRY = { kind: "fact", title: "Office hours move to Thursdays", detail: "From January.", source: "Mikki" };

function suite(name, worker) {
  const call = async (request, env, db) => {
    const realFetch = globalThis.fetch;
    globalThis.fetch = fakeFetch(db);
    try { return await worker.fetch(request, env); }
    finally { globalThis.fetch = realFetch; }
  };
  const mcp = (db, keyOrToken, method, params) =>
    call(req("/mcp", { key: keyOrToken, body: { jsonrpc: "2.0", id: 1, method, params } }), makeEnv(), db);

  test(name + ": add_memory_entry stores an agent-authored entry and audits it", async () => {
    const db = seedDb();
    const res = await call(req("/v1/agent/memory", { key: AGENT_KEY, body: ENTRY }), makeEnv(), db);
    assert.equal(res.status, 201);
    const body = await res.json();
    assert.equal(body.agent, "Michelle Rogers — Executive Agent");
    assert.equal(body.audit_stored, true);
    assert.equal(body.entry.kind, "fact");
    assert.equal(body.entry.title, ENTRY.title);
    assert.equal(body.entry.created_by, null);
    assert.equal(body.entry.created_by_agent_id, "agent-michelle");
    assert.equal(body.entry.created_via, "agent_mcp");

    assert.equal(db.agent_memory_entries.length, 4);
    assert.equal(db.audit_log.length, 1);
    assert.equal(db.audit_log[0].actor, "Michelle Rogers — Executive Agent");
    assert.equal(db.audit_log[0].action, "add_memory_entry");
    assert.equal(db.audit_log[0].target_type, "agent_memory_entry");
    assert.equal(db.audit_log[0].target_id, body.entry.id);
  });

  test(name + ": auth ladder on all three routes — no key 401, unknown 401, paused 403, no memory flag 403", async () => {
    const db = seedDb();
    for (const [path, body] of [
      ["/v1/agent/memory", ENTRY],
      ["/v1/agent/memory/list", {}],
      ["/v1/agent/memory/search", { query: "launch" }],
    ]) {
      assert.equal((await call(req(path, { body }), makeEnv(), db)).status, 401, path + " no key");
      assert.equal((await call(req(path, { key: "not-a-real-key", body }), makeEnv(), db)).status, 401, path + " bad key");
      assert.equal((await call(req(path, { key: PAUSED_KEY, body }), makeEnv(), db)).status, 403, path + " paused");
      const plain = await call(req(path, { key: PLAIN_KEY, body }), makeEnv(), db);
      assert.equal(plain.status, 403, path + " active without memory flag");
      assert.match((await plain.json()).error, /memory capability/);
    }
    assert.equal(db.agent_memory_entries.length, 3, "nothing was written");
    assert.equal(db.audit_log.length, 0);
  });

  test(name + ": add validation — kind vocabulary, required title, length caps", async () => {
    const db = seedDb();
    const env = makeEnv();
    for (const [label, body] of [
      ["bad kind", { ...ENTRY, kind: "rumor" }],
      ["missing kind", { title: "No kind" }],
      ["missing title", { kind: "fact" }],
      ["blank title", { kind: "fact", title: "   " }],
      ["long title", { kind: "fact", title: "x".repeat(301) }],
      ["long detail", { kind: "fact", title: "Ok", detail: "x".repeat(5001) }],
      ["long source", { kind: "fact", title: "Ok", source: "x".repeat(301) }],
      ["non-object", [1, 2]],
    ]) {
      const res = await call(req("/v1/agent/memory", { key: AGENT_KEY, body }), env, db);
      assert.equal(res.status, 400, label);
    }
    // Kind is normalized, detail/source optional.
    const ok = await call(req("/v1/agent/memory", { key: AGENT_KEY, body: { kind: "Idea", title: "Bare minimum" } }), env, db);
    assert.equal(ok.status, 201);
    const stored = db.agent_memory_entries.at(-1);
    assert.equal(stored.kind, "idea");
    assert.equal(stored.detail, "");
    assert.equal(stored.source, null);
    assert.equal(db.agent_memory_entries.length, 4, "only the valid entry landed");
  });

  test(name + ": list is newest-first with kind filter and clamped limit", async () => {
    const db = seedDb();
    const env = makeEnv();
    const all = await (await call(req("/v1/agent/memory/list", { key: AGENT_KEY, body: {} }), env, db)).json();
    assert.deepEqual(all.entries.map((e) => e.id), ["mem-2", "mem-3", "mem-1"]);
    assert.equal(all.count, 3);

    const decisions = await (await call(req("/v1/agent/memory/list", { key: AGENT_KEY, body: { kind: "decision" } }), env, db)).json();
    assert.deepEqual(decisions.entries.map((e) => e.id), ["mem-1"]);

    const clampedLow = await (await call(req("/v1/agent/memory/list", { key: AGENT_KEY, body: { limit: 0 } }), env, db)).json();
    assert.equal(clampedLow.count, 1, "limit clamps up to 1");
    const clampedHigh = await (await call(req("/v1/agent/memory/list", { key: AGENT_KEY, body: { limit: 500 } }), env, db)).json();
    assert.equal(clampedHigh.count, 3, "limit clamps down to 100");

    const badKind = await call(req("/v1/agent/memory/list", { key: AGENT_KEY, body: { kind: "rumor" } }), env, db);
    assert.equal(badKind.status, 400);
  });

  test(name + ": search matches title/detail/source case-insensitively, filters, and cannot inject filters", async () => {
    const db = seedDb();
    const env = makeEnv();
    const launch = await (await call(req("/v1/agent/memory/search", { key: AGENT_KEY, body: { query: "LAUNCH" } }), env, db)).json();
    assert.deepEqual(launch.entries.map((e) => e.id), ["mem-3", "mem-1"], "title match, newest first");
    const detail = await (await call(req("/v1/agent/memory/search", { key: AGENT_KEY, body: { query: "quarter" } }), env, db)).json();
    assert.deepEqual(detail.entries.map((e) => e.id), ["mem-2"], "detail match");
    const source = await (await call(req("/v1/agent/memory/search", { key: AGENT_KEY, body: { query: "slack" } }), env, db)).json();
    assert.deepEqual(source.entries.map((e) => e.id), ["mem-3"], "source match");
    const filtered = await (await call(req("/v1/agent/memory/search", { key: AGENT_KEY, body: { query: "launch", kind: "person" } }), env, db)).json();
    assert.deepEqual(filtered.entries.map((e) => e.id), ["mem-3"], "kind filter applies");

    // PostgREST syntax in the query is stripped, not executed.
    const injected = await call(req("/v1/agent/memory/search", { key: AGENT_KEY, body: { query: "x,detail.ilike.*" } }), env, db);
    assert.equal(injected.status, 200);
    assert.equal((await injected.json()).count, 0);

    for (const [label, body] of [
      ["missing query", {}],
      ["blank query", { query: "  " }],
      ["wildcards only", { query: ",()*%_" }],
      ["long query", { query: "x".repeat(201) }],
      ["bad kind", { query: "launch", kind: "rumor" }],
    ]) {
      const res = await call(req("/v1/agent/memory/search", { key: AGENT_KEY, body }), env, db);
      assert.equal(res.status, 400, label);
    }
  });

  test(name + ": MCP tools/list splits by auth; owner cannot call memory tools; agent can", async () => {
    const db = seedDb();
    const agentList = await (await mcp(db, AGENT_KEY, "tools/list")).json();
    const agentTools = agentList.result.tools.map((t) => t.name);
    for (const tool of ["add_memory_entry", "list_memory_entries", "search_memory_entries", "file_knowledge"]) {
      assert.ok(agentTools.includes(tool), "agent sees " + tool);
    }
    assert.ok(!agentTools.includes("agent_chat"), "agent does not see owner tools");

    const ownerList = await (await mcp(db, "owner-token", "tools/list")).json();
    const ownerTools = ownerList.result.tools.map((t) => t.name);
    assert.ok(ownerTools.includes("agent_chat"));
    for (const tool of ["add_memory_entry", "list_memory_entries", "search_memory_entries"]) {
      assert.ok(!ownerTools.includes(tool), "owner does not see " + tool);
    }

    const ownerCall = await (await mcp(db, "owner-token", "tools/call",
      { name: "add_memory_entry", arguments: ENTRY })).json();
    assert.equal(ownerCall.error.code, -32602);
    assert.match(ownerCall.error.message, /requires agent authentication/);
    assert.equal(db.agent_memory_entries.length, 3, "owner call wrote nothing");

    const added = await (await mcp(db, AGENT_KEY, "tools/call",
      { name: "add_memory_entry", arguments: ENTRY })).json();
    assert.ok(!added.result.isError);
    assert.equal(JSON.parse(added.result.content[0].text).entry.title, ENTRY.title);

    const listed = await (await mcp(db, AGENT_KEY, "tools/call",
      { name: "list_memory_entries", arguments: { kind: "fact" } })).json();
    assert.equal(JSON.parse(listed.result.content[0].text).count, 1);

    const searched = await (await mcp(db, AGENT_KEY, "tools/call",
      { name: "search_memory_entries", arguments: { query: "thursdays" } })).json();
    assert.equal(JSON.parse(searched.result.content[0].text).count, 1);

    const init = await (await call(req("/mcp", {
      body: { jsonrpc: "2.0", id: 1, method: "initialize", params: {} },
    }), makeEnv(), db)).json();
    assert.match(init.result.instructions, /add_memory_entry/);
    assert.match(init.result.instructions, /memory deck/i);
  });

  test(name + ": chat recalls recent memory entries and fails soft without the table", async () => {
    const db = seedDb();
    const calls = [];
    const ai = { async run(model, inputs) { calls.push(inputs); return { response: "Noted." }; } };
    const chat = (database) => call(req("/v1/chat", {
      token: "owner-token",
      body: { agent_id: "agent-michelle", messages: [{ role: "user", content: "When is the launch freeze?" }] },
    }), makeEnv({ AI: ai }), database);

    const res = await chat(db);
    assert.equal(res.status, 200);
    const sent = calls.at(-1).messages;
    assert.equal(sent[0].content, "You are the Executive Agent.");
    assert.equal(sent[1].role, "system");
    assert.match(sent[1].content, /Agent memory deck/);
    assert.match(sent[1].content, /Launch freeze starts 7 Nov/);
    assert.match(sent[1].content, /\[number · 2026-12-03\] Trial conversion is 8\.4%/);
    // Identity re-anchor after the memory block, before the conversation:
    // specialist identity must survive memory dilution (2026-12-13).
    assert.match(sent[2].content, /Canonical Interplanetary Fund \(IFund\) facts/);
    assert.equal(sent[3].role, "system");
    assert.match(sent[3].content, /^You are Michelle Rogers — Executive Agent\./);
    assert.match(sent[3].content, /never as a generic AI assistant/);
    assert.equal(sent.at(-1).content, "When is the launch freeze?");

    // Before migration step 22 is applied the table does not exist:
    // chat must proceed exactly as before, with no memory system message.
    const bare = seedDb();
    delete bare.agent_memory_entries;
    const res2 = await chat(bare);
    assert.equal(res2.status, 200);
    const sent2 = calls.at(-1).messages;
    assert.equal(sent2.length, 4, "system prompt + canonical facts + identity anchor + user message");
    assert.match(sent2[2].content, /^You are Michelle Rogers — Executive Agent\./);
    assert.ok(!sent2.some((m) => /memory deck/i.test(m.content)));
  });

  test(name + ": non-POST is 405 and there is no agent update/delete route", async () => {
    const db = seedDb();
    for (const path of ["/v1/agent/memory", "/v1/agent/memory/list", "/v1/agent/memory/search"]) {
      const res = await call(req(path, { method: "GET", key: AGENT_KEY }), makeEnv(), db);
      assert.equal(res.status, 405, path);
    }
    for (const path of ["/v1/agent/memory/delete", "/v1/agent/memory/update"]) {
      const res = await call(req(path, { key: AGENT_KEY, body: { id: "mem-1" } }), makeEnv(), db);
      assert.equal(res.status, 404, path + " does not exist");
    }
    assert.equal(db.agent_memory_entries.length, 3);
  });
}

suite("canonical worker memory", canonicalWorker);
suite("nested worker memory", nestedWorker);
