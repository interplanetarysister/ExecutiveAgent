// Browser skill + audit-fix tests: the Dec 1 browser routes
// (browser_read / browser_screenshot / browser_request /
// browser_task_status / complete_browser_task) and the Nov 30 audit fix
// (POST /v1/agent/knowledge reports audit_stored / audit_status instead
// of silently dropping a failed audit insert).
//
// Runs locally with no network and no secrets: PostgREST is stubbed at
// globalThis.fetch with an in-memory table store, the Browser Run
// binding is a fake quickAction, and R2 is a Map. The suite runs against
// BOTH Worker copies, which the repo requires to stay byte-identical.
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
const BROWSER_KEY = "browser-secret-key";
const NODIRECT_KEY = "nodirect-secret-key";
const NOREQUEST_KEY = "norequest-secret-key";
const OTHER_KEY = "other-secret-key";
const BROWSER_HASH = await sha256Hex(BROWSER_KEY);
const NODIRECT_HASH = await sha256Hex(NODIRECT_KEY);
const NOREQUEST_HASH = await sha256Hex(NOREQUEST_KEY);
const OTHER_HASH = await sha256Hex(OTHER_KEY);

const USERS = {
  "owner-token":      { id: "user-owner",      email: "owner@example.com", email_confirmed_at: "2026-01-01T00:00:00Z" },
  "researcher-token": { id: "user-researcher", email: "owner@example.com", email_confirmed_at: "2026-01-01T00:00:00Z" },
};
const MEMBERSHIPS = {
  "owner-token":      [{ role: "owner", active: true }],
  "researcher-token": [{ role: "researcher", active: true }],
};

function seedDb() {
  return {
    agents: [
      { id: "agent-browser", name: "Michelle Rogers — Executive Agent", status: "active", submission_count: 3, api_key_hash: BROWSER_HASH,
        capabilities: { knowledge_entry: true, research_submission: true, browser_direct: true, browser_request: true } },
      { id: "agent-nodirect", name: "No Direct", status: "active", submission_count: 0, api_key_hash: NODIRECT_HASH,
        capabilities: { browser_request: true } },
      { id: "agent-norequest", name: "No Request", status: "active", submission_count: 0, api_key_hash: NOREQUEST_HASH,
        capabilities: { browser_direct: true } },
      { id: "agent-other", name: "Other Agent", status: "active", submission_count: 0, api_key_hash: OTHER_HASH,
        capabilities: { browser_direct: true, browser_request: true } },
    ],
    browser_tasks: [],
    browser_usage_daily: [],
    sources: [],
    knowledge: [],
    executive_research: [],
    audit_log: [],
    failAudit: false,
  };
}

// In-memory PostgREST stand-in covering exactly the query shapes the
// Worker issues (eq. filters, POST insert with representation, PATCH),
// plus the Auth + membership reads the owner-only complete route needs.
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
      return jsonRes(MEMBERSHIPS[token] ?? []);
    }
    if (u.origin === SUPABASE_URL && u.pathname.startsWith("/rest/v1/")) {
      const table = u.pathname.slice("/rest/v1/".length);
      const rows = db[table];
      if (!rows) return jsonRes({ message: "unknown table" }, 404);
      const method = init.method || "GET";
      if (db.failAudit && table === "audit_log" && method === "POST") {
        return jsonRes({ message: "permission denied for sequence audit_log_id_seq" }, 403);
      }
      const filters = [...u.searchParams.entries()]
        .filter(([k]) => !["select", "order", "limit", "offset"].includes(k));
      const match = (row) => filters.every(([k, v]) => {
        if (v.startsWith("in.(")) return v.slice(4, -1).split(",").includes(String(row[k]));
        return String(row[k]) === v.replace(/^eq\./, "");
      });
      if (method === "GET") return jsonRes(rows.filter(match).map(r => ({ ...r })));
      if (method === "POST") {
        const payload = JSON.parse(init.body);
        const inserted = (Array.isArray(payload) ? payload : [payload]).map(p => {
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

// Fake Browser Run binding: quickAction answers with the shapes the
// Worker parses (a JSON envelope for markdown, a PNG for screenshots).
function fakeBrowser({ markdown = "# Hello\n\nA page.", pageStatus = 200, markdownOk = true, screenshotBytes = 3 } = {}) {
  return {
    async quickAction(action, _opts) {
      if (action === "markdown") {
        if (!markdownOk) return { ok: true, text: async () => JSON.stringify({ success: false, error: "page not found" }) };
        return { ok: true, text: async () => JSON.stringify({ success: true, result: markdown, meta: { status: pageStatus } }) };
      }
      if (action === "screenshot") {
        return { ok: true, headers: { get: () => "image/png" }, arrayBuffer: async () => new Uint8Array(screenshotBytes).fill(7).buffer };
      }
      throw new Error("Unexpected quickAction: " + action);
    },
  };
}

function fakeBucket() {
  const store = new Map();
  return {
    store,
    async put(key, data, opts) { store.set(key, { data: new Uint8Array(data), contentType: opts?.httpMetadata?.contentType }); },
    async get(key) {
      const v = store.get(key);
      if (!v) return null;
      return { body: v.data, httpMetadata: { contentType: v.contentType } };
    },
  };
}

function makeEnv(db, extra = {}) {
  return {
    SUPABASE_URL,
    SUPABASE_PUBLISHABLE_KEY: "test-publishable-key",
    SUPABASE_SERVICE_ROLE_KEY: "test-service-role-key",
    EXECUTIVE_OWNER_EMAILS: "owner@example.com",
    BROWSER: fakeBrowser(),
    RESEARCH_BUCKET: fakeBucket(),
    ...extra,
  };
}

function req(path, { method = "POST", key, token, body, rawBody } = {}) {
  const headers = { "content-type": "application/json" };
  if (key) headers.authorization = "Bearer " + key;
  if (token) headers.authorization = "Bearer " + token;
  return new Request("https://worker.test" + path, { method, headers, body: rawBody ?? (body === undefined ? undefined : JSON.stringify(body)) });
}

const FINDING = {
  department: "technology",
  topic: "open-courseware",
  title: "MIT OCW 6.100L — Introduction to CS and Programming using Python",
  summary: "MIT OpenCourseWare publishes the full course free: lectures, problem sets, exams.",
  source_url: "https://ocw.mit.edu/courses/6-100l",
  source_name: "MIT OpenCourseWare",
};

function suite(name, worker) {
  const call = async (request, env, db) => {
    const realFetch = globalThis.fetch;
    globalThis.fetch = fakeFetch(db);
    try { return await worker.fetch(request, env); }
    finally { globalThis.fetch = realFetch; }
  };

  // --- browser_read ---------------------------------------------------------
  test(name + ": browser_read unwraps the markdown envelope and records the task + budget", async () => {
    const db = seedDb();
    const env = makeEnv(db);
    const res = await call(req("/v1/agent/browser-read", { key: BROWSER_KEY, body: { url: "https://example.com/page", goal: "Check the claim" } }), env, db);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.markdown, "# Hello\n\nA page.");
    assert.equal(body.chars, "# Hello\n\nA page.".length);
    assert.equal(body.truncated, false);
    assert.equal(body.page_status, 200);
    assert.equal(body.browser_seconds, 1);
    assert.equal(body.daily_seconds_cap, 480);
    assert.equal(body.daily_seconds_used, 1);
    assert.ok(body.task_id);
    const task = db.browser_tasks.find(t => t.id === body.task_id);
    assert.equal(task.status, "done");
    assert.equal(task.kind, "direct");
    assert.equal(task.url, "https://example.com/page");
    assert.equal(task.result_text, "# Hello\n\nA page.");
    assert.equal(task.browser_seconds, 1);
    assert.ok(task.completed_at);
    assert.equal(db.browser_usage_daily.length, 1);
    assert.equal(db.browser_usage_daily[0].usage_date, TODAY);
    assert.equal(db.browser_usage_daily[0].browser_seconds, 1);
    assert.equal(db.browser_usage_daily[0].calls, 1);
  });

  test(name + ": browser_read truncates over-long pages at 12000 chars", async () => {
    const db = seedDb();
    const long = "x".repeat(13000);
    const env = makeEnv(db, { BROWSER: fakeBrowser({ markdown: long }) });
    const res = await call(req("/v1/agent/browser-read", { key: BROWSER_KEY, body: { url: "https://example.com/long" } }), env, db);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.truncated, true);
    assert.equal(body.chars, 13000);
    assert.equal(body.markdown.length, 12000);
    assert.match(db.browser_tasks[0].result_summary, /truncated to 12000/);
  });

  test(name + ": browser_read failure marks the task failed with 502", async () => {
    const db = seedDb();
    const env = makeEnv(db, { BROWSER: fakeBrowser({ markdownOk: false }) });
    const res = await call(req("/v1/agent/browser-read", { key: BROWSER_KEY, body: { url: "https://example.com/missing" } }), env, db);
    assert.equal(res.status, 502);
    const body = await res.json();
    assert.match(body.error, /could not read the page/);
    assert.equal(db.browser_tasks[0].status, "failed");
    assert.ok(db.browser_tasks[0].error);
  });

  test(name + ": browser_read ladder — no key 401, no browser_direct 403, no binding 503, bad URL 400, spent budget 429", async () => {
    const db = seedDb();
    const env = makeEnv(db);
    const noKey = await call(req("/v1/agent/browser-read", { body: { url: "https://example.com/" } }), env, db);
    assert.equal(noKey.status, 401);
    const noFlag = await call(req("/v1/agent/browser-read", { key: NODIRECT_KEY, body: { url: "https://example.com/" } }), env, db);
    assert.equal(noFlag.status, 403);
    const bare = makeEnv(db);
    delete bare.BROWSER;
    const noBinding = await call(req("/v1/agent/browser-read", { key: BROWSER_KEY, body: { url: "https://example.com/" } }), bare, db);
    assert.equal(noBinding.status, 503);
    for (const bad of ["ftp://example.com/x", "http://localhost:3000/", "http://192.168.1.1/", "not a url"]) {
      const res = await call(req("/v1/agent/browser-read", { key: BROWSER_KEY, body: { url: bad } }), env, db);
      assert.equal(res.status, 400, `${bad} is 400`);
    }
    const spent = seedDb();
    spent.browser_usage_daily.push({ usage_date: TODAY, browser_seconds: 470, calls: 9 });
    const over = await call(req("/v1/agent/browser-read", { key: BROWSER_KEY, body: { url: "https://example.com/" } }), makeEnv(spent), spent);
    assert.equal(over.status, 429);
    assert.equal((await over.json()).daily_seconds_used, 470);
    assert.equal(db.browser_tasks.length, 0, "no task is recorded for refused reads");
  });

  test(name + ": browser_read rejects non-POST with 405", async () => {
    const db = seedDb();
    const res = await call(req("/v1/agent/browser-read", { method: "GET", key: BROWSER_KEY }), makeEnv(db), db);
    assert.equal(res.status, 405);
  });

  // --- browser_screenshot ---------------------------------------------------
  test(name + ": browser_screenshot stores the PNG in R2 and records the task", async () => {
    const db = seedDb();
    const env = makeEnv(db);
    const res = await call(req("/v1/agent/browser-screenshot", { key: BROWSER_KEY, body: { url: "https://example.com/page", goal: "Visual proof" } }), env, db);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.bytes, 3);
    assert.equal(body.r2_key, "browser-screenshots/" + body.task_id + ".png");
    assert.ok(env.RESEARCH_BUCKET.store.has(body.r2_key));
    assert.equal(env.RESEARCH_BUCKET.store.get(body.r2_key).contentType, "image/png");
    const task = db.browser_tasks.find(t => t.id === body.task_id);
    assert.equal(task.status, "done");
    assert.equal(task.r2_key, body.r2_key);
  });

  test(name + ": browser_screenshot without storage is 503; without the flag is 403", async () => {
    const db = seedDb();
    const bare = makeEnv(db);
    delete bare.RESEARCH_BUCKET;
    const noBucket = await call(req("/v1/agent/browser-screenshot", { key: BROWSER_KEY, body: { url: "https://example.com/" } }), bare, db);
    assert.equal(noBucket.status, 503);
    const noFlag = await call(req("/v1/agent/browser-screenshot", { key: NODIRECT_KEY, body: { url: "https://example.com/" } }), makeEnv(db), db);
    assert.equal(noFlag.status, 403);
  });

  // --- browser_request / task status / complete ------------------------------
  test(name + ": browser_request files a pending task; state-changing goals need owner approval", async () => {
    const db = seedDb();
    const env = makeEnv(db);
    const readOnly = await call(req("/v1/agent/browser-request", { key: BROWSER_KEY, body: { url: "https://example.com/grant", goal: "Read the grant listing" } }), env, db);
    assert.equal(readOnly.status, 201);
    assert.equal((await readOnly.json()).needs_owner_approval, false);
    const stateChanging = await call(req("/v1/agent/browser-request", { key: BROWSER_KEY, body: { url: "https://example.com/login", goal: "Sign in and submit the application", steps: ["Sign in", "Submit the form"] } }), env, db);
    assert.equal(stateChanging.status, 201);
    const flagged = await stateChanging.json();
    assert.equal(flagged.needs_owner_approval, true);
    assert.match(flagged.note, /owner must approve/);
    assert.equal(db.browser_tasks.length, 2);
    assert.equal(db.browser_tasks[0].status, "pending");
    assert.equal(db.browser_tasks[0].kind, "request");
    assert.equal(db.browser_tasks[1].needs_owner_approval, true);
    assert.deepEqual(db.browser_tasks[1].steps, ["Sign in", "Submit the form"]);
  });

  test(name + ": browser_request validation — goal required, bad URL 400, no flag 403", async () => {
    const db = seedDb();
    const env = makeEnv(db);
    const noGoal = await call(req("/v1/agent/browser-request", { key: BROWSER_KEY, body: { url: "https://example.com/" } }), env, db);
    assert.equal(noGoal.status, 400);
    const badUrl = await call(req("/v1/agent/browser-request", { key: BROWSER_KEY, body: { goal: "Read it", url: "ftp://example.com/" } }), env, db);
    assert.equal(badUrl.status, 400);
    const noFlag = await call(req("/v1/agent/browser-request", { key: NOREQUEST_KEY, body: { goal: "Read it" } }), env, db);
    assert.equal(noFlag.status, 403);
    assert.equal(db.browser_tasks.length, 0);
  });

  test(name + ": browser_task_status returns the agent's own task and 404s anyone else's", async () => {
    const db = seedDb();
    const env = makeEnv(db);
    const filed = await call(req("/v1/agent/browser-request", { key: BROWSER_KEY, body: { goal: "Read the listing" } }), env, db);
    const taskId = (await filed.json()).task_id;
    const own = await call(req("/v1/agent/browser-task-status", { key: BROWSER_KEY, body: { task_id: taskId } }), env, db);
    assert.equal(own.status, 200);
    const ownBody = await own.json();
    assert.equal(ownBody.task.id, taskId);
    assert.equal(ownBody.task.status, "pending");
    const other = await call(req("/v1/agent/browser-task-status", { key: OTHER_KEY, body: { task_id: taskId } }), env, db);
    assert.equal(other.status, 404);
    const missing = await call(req("/v1/agent/browser-task-status", { key: BROWSER_KEY, body: {} }), env, db);
    assert.equal(missing.status, 400);
  });

  test(name + ": complete_browser_task completes a request, and only a request, for the owner", async () => {
    const db = seedDb();
    db.browser_tasks.push(
      { id: "task-request", agent_id: "agent-browser", kind: "request", url: "https://example.com/", goal: "Read it", status: "pending" },
      { id: "task-direct", agent_id: "agent-browser", kind: "direct", url: "https://example.com/", goal: "Read it", status: "running" },
      { id: "task-done", agent_id: "agent-browser", kind: "request", url: "https://example.com/", goal: "Read it", status: "done" },
    );
    const env = makeEnv(db);
    const done = await call(req("/v1/browser-tasks/complete", { token: "owner-token", body: { task_id: "task-request", status: "done", result_text: "The listing is open.", result_summary: "Grant open until Dec 7" } }), env, db);
    assert.equal(done.status, 200);
    assert.deepEqual(await done.json(), { task_id: "task-request", status: "done" });
    const row = db.browser_tasks.find(t => t.id === "task-request");
    assert.equal(row.status, "done");
    assert.equal(row.result_text, "The listing is open.");
    assert.ok(row.completed_at);
    const direct = await call(req("/v1/browser-tasks/complete", { token: "owner-token", body: { task_id: "task-direct", status: "done" } }), env, db);
    assert.equal(direct.status, 400);
    const already = await call(req("/v1/browser-tasks/complete", { token: "owner-token", body: { task_id: "task-done", status: "failed", error: "too late" } }), env, db);
    assert.equal(already.status, 400);
    const badStatus = await call(req("/v1/browser-tasks/complete", { token: "owner-token", body: { task_id: "task-request", status: "pending" } }), env, db);
    assert.equal(badStatus.status, 400);
    const gone = await call(req("/v1/browser-tasks/complete", { token: "owner-token", body: { task_id: "task-nope", status: "done" } }), env, db);
    assert.equal(gone.status, 404);
  });

  test(name + ": complete_browser_task auth — anonymous 401, researcher 403, GET 405", async () => {
    const db = seedDb();
    db.browser_tasks.push({ id: "task-request", agent_id: "agent-browser", kind: "request", goal: "Read it", status: "pending" });
    const env = makeEnv(db);
    const anon = await call(req("/v1/browser-tasks/complete", { body: { task_id: "task-request", status: "done" } }), env, db);
    assert.equal(anon.status, 401);
    const researcher = await call(req("/v1/browser-tasks/complete", { token: "researcher-token", body: { task_id: "task-request", status: "done" } }), env, db);
    assert.equal(researcher.status, 403);
    const get = await call(req("/v1/browser-tasks/complete", { method: "GET", token: "owner-token" }), env, db);
    assert.equal(get.status, 405);
    assert.equal(db.browser_tasks[0].status, "pending");
  });

  // --- audit fix (Nov 30) -----------------------------------------------------
  test(name + ": knowledge filing reports audit_stored true and writes the audit row", async () => {
    const db = seedDb();
    const res = await call(req("/v1/agent/knowledge", { key: BROWSER_KEY, body: FINDING }), makeEnv(db), db);
    assert.equal(res.status, 201);
    const body = await res.json();
    assert.equal(body.audit_stored, true);
    assert.equal(body.audit_status, 201);
    assert.equal(db.audit_log.length, 1);
    assert.equal(db.audit_log[0].action, "record_finding");
    assert.equal(db.audit_log[0].target_id, body.knowledge_id);
  });

  test(name + ": knowledge filing still succeeds but reports audit_stored false when the audit insert fails", async () => {
    const db = seedDb();
    db.failAudit = true;
    const res = await call(req("/v1/agent/knowledge", { key: BROWSER_KEY, body: FINDING }), makeEnv(db), db);
    assert.equal(res.status, 201);
    const body = await res.json();
    assert.equal(body.audit_stored, false);
    assert.equal(body.audit_status, 403);
    assert.ok(body.audit_error);
    assert.equal(db.audit_log.length, 0);
    assert.equal(db.knowledge.length, 1, "the finding itself still lands");
  });

  // --- MCP surface ------------------------------------------------------------
  test(name + ": MCP initialize instructions name the five knowledge skills", async () => {
    const db = seedDb();
    const res = await call(req("/mcp", { body: { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26" } } }), makeEnv(db), db);
    assert.equal(res.status, 200);
    const body = await res.json();
    const instructions = body.result.instructions;
    for (const skill of ["business-law", "economics", "investing", "psychology", "social-engineering"]) {
      assert.ok(instructions.includes(skill), `instructions name ${skill}`);
    }
    assert.ok(instructions.includes("file_knowledge"));
  });
}

suite("canonical worker browser", canonicalWorker);
suite("nested worker browser", nestedWorker);
