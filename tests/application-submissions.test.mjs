// Application submissions tests: POST
// /v1/agent/application-submissions[/list|/search|/get] and the MCP
// record/list/search_application_submissions tools — the agent half
// of executive.application_submissions (RLS is covered in
// tests/migrations.test.mjs).
//
// Runs locally with no network and no secrets: PostgREST is stubbed
// at globalThis.fetch with an in-memory store (including the
// on_conflict=slug merge-duplicates upsert). Both Worker copies,
// which must stay byte-identical.
import test from "node:test";
import assert from "node:assert/strict";
import canonicalWorker from "../cloudflare/executive-agent-research.mjs";
import nestedWorker from "../executiveagent/src/research-worker.mjs";

const SUPABASE_URL = "https://bimmfmydbmooarobilsq.supabase.co";

async function sha256Hex(text) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
const AGENT_KEY = "submissions-secret-key"; // active, application_submissions capability
const PLAIN_KEY = "plain-secret-key";       // active, no capability
const AGENT_HASH = await sha256Hex(AGENT_KEY);
const PLAIN_HASH = await sha256Hex(PLAIN_KEY);

function seedDb() {
  return {
    agents: [
      { id: "agent-michelle", name: "Michelle Rogers — Executive Agent", status: "active",
        submission_count: 5, api_key_hash: AGENT_HASH,
        capabilities: { memory: true, application_submissions: true } },
      { id: "agent-plain", name: "Plain Agent", status: "active", submission_count: 0,
        api_key_hash: PLAIN_HASH, capabilities: { memory: true } },
    ],
    application_submissions: [
      { id: "sub-1", slug: "example-submitted-2026", program: "Example Submitted Grant",
        funder: "Example Foundation", status: "submitted", fee_status: "free", fee_amount: 0,
        award_amount: 1000, currency: "USD", deadline_at: "2027-01-07T04:59:00Z",
        submitted_on: "2026-12-15", confirmation: "Application Has Been Submitted Successfully",
        packet_content: "packet body with zebra phrase", packet_source: "test packet",
        outcome: null, next_action: "Record the video", source: "test",
        created_via: "backfill", created_at: "2026-12-15T00:00:00Z", updated_at: "2026-12-15T00:00:00Z" },
      { id: "sub-2", slug: "example-prepared-2026", program: "Example Prepared Grant",
        funder: null, status: "prepared", fee_status: "fee_required_unpaid", fee_amount: 15,
        award_amount: 2500, currency: "USD", deadline_at: "2026-12-31T23:59:00Z",
        submitted_on: null, confirmation: null, packet_content: "draft copy",
        packet_source: null, outcome: null, next_action: "Owner fee decision", source: "test",
        created_via: "backfill", created_at: "2026-12-14T00:00:00Z", updated_at: "2026-12-14T00:00:00Z" },
    ],
    audit_log: [],
  };
}

function fakeFetch(db) {
  let seq = 0;
  const jsonRes = (data, status = 200) =>
    new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
  return async (url, init = {}) => {
    const u = new URL(url);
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
        const limit = Number(u.searchParams.get("limit"));
        if (Number.isFinite(limit) && limit > 0) out = out.slice(0, limit);
        // Honour the select list so packet_content absence is provable.
        const select = (u.searchParams.get("select") || "").split(",");
        return jsonRes(out.map((r) => Object.fromEntries(
          select.filter((c) => c in r).map((c) => [c, r[c]]))));
      }
      if (method === "POST") {
        const payload = JSON.parse(init.body);
        const conflict = u.searchParams.get("on_conflict");
        const inserted = (Array.isArray(payload) ? payload : [payload]).map((p) => {
          if (conflict && rows.some((r) => r[conflict] === p[conflict])) {
            const row = rows.find((r) => r[conflict] === p[conflict]);
            Object.assign(row, p);
            return { ...row };
          }
          const row = { id: "row-" + (++seq), created_at: new Date().toISOString(), ...p };
          rows.push(row);
          return { ...row };
        });
        return jsonRes(inserted, 201);
      }
      return jsonRes({ message: "method not supported by fake" }, 405);
    }
    throw new Error("Unexpected fetch in tests: " + u.href);
  };
}

function makeEnv() {
  return {
    SUPABASE_URL,
    SUPABASE_PUBLISHABLE_KEY: "test-publishable-key",
    SUPABASE_SERVICE_ROLE_KEY: "test-service-role-key",
    EXECUTIVE_OWNER_EMAILS: "owner@example.com",
  };
}

async function call(worker, db, path, body, key = AGENT_KEY) {
  const original = globalThis.fetch;
  globalThis.fetch = fakeFetch(db);
  try {
    const res = await worker.fetch(new Request("https://worker.example" + path, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer " + key },
      body: JSON.stringify(body),
    }), makeEnv());
    return { status: res.status, data: await res.json() };
  } finally {
    globalThis.fetch = original;
  }
}

for (const [label, worker] of [["canonical", canonicalWorker], ["nested", nestedWorker]]) {
  test(`application submissions (${label}): record/upsert/list/search/get + gates`, async () => {
    const db = seedDb();

    // Capability gate: memory alone does not unlock submissions.
    let r = await call(worker, db, "/v1/agent/application-submissions/list", {}, PLAIN_KEY);
    assert.equal(r.status, 403);
    assert.match(r.data.error, /application_submissions capability/);

    // Validation: bad slug/status/fee/date never reach the store.
    for (const body of [
      { slug: "Bad Slug", program: "X" },
      { slug: "ok-slug", program: "X", status: "pending" },
      { slug: "ok-slug", program: "X", fee_status: "paid-ish" },
      { slug: "ok-slug", program: "X", submitted_on: "Dec 15" },
      { slug: "ok-slug", program: "X", fee_amount: -5 },
      { slug: "ok-slug" },
    ]) {
      r = await call(worker, db, "/v1/agent/application-submissions", body);
      assert.equal(r.status, 400, JSON.stringify(body));
    }
    assert.equal(db.application_submissions.length, 2, "invalid records stored nothing");

    // Record a new application with a packet larger than the memory cap.
    const packet = "x".repeat(6000);
    r = await call(worker, db, "/v1/agent/application-submissions", {
      slug: "new-grant-2026", program: "New Grant", status: "prepared",
      fee_status: "free", fee_amount: 0, award_amount: 5000,
      deadline_at: "2027-01-15T04:59:00Z", packet_content: packet,
      packet_source: "prepared packet", source: "test",
    });
    assert.equal(r.status, 201);
    assert.equal(r.data.entry.slug, "new-grant-2026");
    assert.equal(r.data.packet_chars, 6000);
    assert.equal(r.data.entry.packet_content, undefined, "record response omits packet body");
    assert.equal(r.data.audit_stored, true);
    assert.equal(db.audit_log.at(-1).action, "record_application_submission");

    // Upsert by slug progresses status without duplicating the row,
    // and unknown confirmation stays null rather than invented.
    r = await call(worker, db, "/v1/agent/application-submissions", {
      slug: "new-grant-2026", program: "New Grant", status: "submitted",
      fee_status: "free", fee_amount: 0, submitted_on: "2026-12-15",
      packet_content: packet,
    });
    assert.equal(r.status, 201);
    assert.equal(db.application_submissions.filter((x) => x.slug === "new-grant-2026").length, 1);
    assert.equal(r.data.entry.status, "submitted");
    assert.equal(r.data.entry.confirmation, null);

    // List: status filter, packet omitted by default, included on ask.
    r = await call(worker, db, "/v1/agent/application-submissions/list", { status: "submitted" });
    assert.equal(r.status, 200);
    assert.equal(r.data.count, 2);
    assert.ok(r.data.entries.every((e) => e.packet_content === undefined));
    r = await call(worker, db, "/v1/agent/application-submissions/list", { include_packet: true, limit: 1 });
    assert.equal(typeof r.data.entries[0].packet_content, "string");

    // Search hits packet content; get returns the full record.
    r = await call(worker, db, "/v1/agent/application-submissions/search", { query: "zebra" });
    assert.equal(r.data.count, 1);
    assert.equal(r.data.entries[0].slug, "example-submitted-2026");
    r = await call(worker, db, "/v1/agent/application-submissions/get", { slug: "example-submitted-2026" });
    assert.equal(r.status, 200);
    assert.match(r.data.entry.packet_content, /zebra/);
    r = await call(worker, db, "/v1/agent/application-submissions/get", { slug: "missing-2026" });
    assert.equal(r.status, 404);
  });

  test(`application submissions MCP tools (${label})`, async () => {
    const db = seedDb();
    let r = await call(worker, db, "/mcp", { jsonrpc: "2.0", id: 1, method: "tools/list" });
    const names = r.data.result.tools.map((t) => t.name);
    for (const name of ["record_application_submission", "list_application_submissions", "search_application_submissions"]) {
      assert.ok(names.includes(name), name + " listed for agent auth");
    }
    r = await call(worker, db, "/mcp", {
      jsonrpc: "2.0", id: 2, method: "tools/call",
      params: { name: "list_application_submissions", arguments: { status: "prepared" } },
    });
    const payload = JSON.parse(r.data.result.content[0].text);
    assert.equal(payload.count, 1);
    assert.equal(payload.entries[0].slug, "example-prepared-2026");
  });
}
