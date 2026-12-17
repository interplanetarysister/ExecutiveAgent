/**
 * Michelle Rogers Executive - private R2 document API plus the Phase 2
 * Veritas Nexus feature routes (agent submissions, agent knowledge entry,
 * agent memory deck, application submissions, verifier, judge, chat).
 * Supabase Auth validates confirmed owner email addresses for the document
 * API and the console-triggered routes. The agent submission route instead
 * authenticates registered agents by bearer key and writes through the
 * Supabase service-role key held in the SUPABASE_SERVICE_ROLE_KEY Worker
 * secret (set at deploy time; never committed, never logged). AI features
 * use the Workers AI binding (env.AI) when bound and fall back to
 * deterministic heuristics when it is not. No R2 S3 key or Cloudflare
 * management token is needed.
 */
const RELEASE = "2026.12.17-2";
const JSON_HEADERS = { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer", "x-frame-options": "DENY", "content-security-policy": "default-src 'none'; sandbox", "x-executive-worker-release": RELEASE };
const allowedTypes = new Set(["application/pdf","text/plain","text/markdown","application/json"]);
const ERROR_CODES = {400:"invalid_request",401:"unauthorized",403:"forbidden",404:"not_found",405:"method_not_allowed",409:"conflict",413:"payload_too_large",415:"unsupported_media_type",429:"rate_limited",502:"upstream_error",503:"not_configured"};
// Additive structured errors: every {error} body also carries a stable
// machine-readable code; existing fields are never renamed or removed.
const json = (body, status = 200, extraHeaders) => {
  const out = body && typeof body === "object" && !Array.isArray(body) && typeof body.error === "string" && !body.code
    ? { ...body, code: ERROR_CODES[status] || "error" } : body;
  const headers = { ...JSON_HEADERS, ...(status === 401 ? { "www-authenticate": "Bearer" } : {}), ...extraHeaders };
  return new Response(JSON.stringify(out), {status, headers});
};
const methodNotAllowed = (allow) => json({error:"Method not allowed"}, 405, { allow });
// Upstream timeouts: a hung Supabase/AI/Browser call must fail honestly
// (502/503/fallback) instead of hanging the request to the platform limit.
async function fetchWithTimeout(url, init = {}, ms = 10000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try { return await fetch(url, { ...init, signal: ctrl.signal }); }
  finally { clearTimeout(timer); }
}
function withTimeout(promise, ms, label) {
  let timer;
  const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(label + " timed out")), ms); });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}
// Isolate-local abuse guard (defense in depth; auth + quotas remain the
// real limits). Generous ceiling so legitimate agent bursts never trip it.
const RATE_LIMIT_PER_MINUTE = 240;
const rateBuckets = new Map();
function rateLimited(request, pathname) {
  const ip = request.headers.get("cf-connecting-ip") || (request.headers.get("x-forwarded-for") || "").split(",")[0].trim() || "unknown";
  const now = Date.now();
  const key = ip + " " + pathname;
  let bucket = rateBuckets.get(key);
  if (!bucket || now - bucket.start >= 60000) { bucket = { start: now, count: 0 }; rateBuckets.set(key, bucket); }
  if (rateBuckets.size > 5000) { for (const [k, v] of rateBuckets) if (now - v.start >= 60000) rateBuckets.delete(k); }
  bucket.count += 1;
  return bucket.count > RATE_LIMIT_PER_MINUTE ? Math.max(1, Math.ceil((bucket.start + 60000 - now) / 1000)) : 0;
}

function validKey(key) {
  if (!key || key.length > 180 || !/^[a-zA-Z0-9][a-zA-Z0-9._/-]*$/.test(key)) return false;
  return !key.split("/").some(part => !part || part === "." || part === "..");
}

async function authenticate(request, env) {
  const header = request.headers.get("authorization") || "";
  const match = /^Bearer\s+([^\s]+)$/i.exec(header);
  if (!match) return { error: json({error: "Authentication required"}, 401) };
  if (!env.SUPABASE_URL || !env.SUPABASE_PUBLISHABLE_KEY || !env.EXECUTIVE_OWNER_EMAILS) {
    return { error: json({error: "Executive owner authentication has not been configured"}, 503) };
  }
  let base;
  try { base = new URL(String(env.SUPABASE_URL).trim()); } catch { return { error: json({error: "Invalid authentication configuration"}, 503) }; }
  if (base.protocol !== "https:" || base.hostname !== "bimmfmydbmooarobilsq.supabase.co" || base.pathname !== "/") {
    return { error: json({error: "Invalid authentication configuration"}, 503) };
  }
  try {
    const response = await fetchWithTimeout(new URL("/auth/v1/user", base), {
      headers: { "apikey": String(env.SUPABASE_PUBLISHABLE_KEY).trim(), "authorization": "Bearer " + match[1] },
      redirect: "manual"
    });
    if (!response.ok) return { error: json({error: "Invalid session"}, 401) };
    const user = await response.json();
    const allowed = String(env.EXECUTIVE_OWNER_EMAILS).split(",").map(x => x.trim().toLowerCase());
    if (!user?.id || !user.email_confirmed_at || !allowed.includes(String(user.email || "").toLowerCase())) {
      return { error: json({error: "Not authorized for executive documents"}, 403) };
    }
    // Require an active membership in the canonical Supabase access-control table.
    const membershipUrl = new URL("/rest/v1/executive_memberships",base);
    membershipUrl.searchParams.set("user_id","eq."+user.id);
    membershipUrl.searchParams.set("select","role,active");
    const membershipResponse = await fetchWithTimeout(membershipUrl,{
      headers:{apikey:String(env.SUPABASE_PUBLISHABLE_KEY).trim(),authorization:"Bearer "+match[1]},redirect:"manual"
    });
    if (!membershipResponse.ok) return {error:json({error:"Membership verification unavailable"},503)};
    const memberships = await membershipResponse.json();
    if (!Array.isArray(memberships) || !memberships.some(m=>m.active && ["owner","admin"].includes(m.role))) {
      return {error:json({error:"Executive membership required"},403)};
    }
    return { id: user.id, token: match[1] };
  } catch (error) {
    console.error("Executive upstream auth error", error?.name || "unknown");
    return { error: json({error: "Authentication service unavailable"}, 503) };
  }
}

// ---------------------------------------------------------------------------
// Phase 2 — Veritas Nexus feature parity: agent submission API, verifier,
// judge, and agent chat. Database access goes through Supabase REST.
// Two credential modes are used, deliberately:
//   * Agent submissions use the service-role key from the Worker secret
//     named by SERVICE_KEY_ENV (set at deploy time; never committed) because
//     submitting agents hold no user JWT and the tables' RLS is member-only.
//   * Console-triggered verification, judging, and chat use the calling
//     member's own JWT, so RLS decides what they may read and write
//     (owner-or-admin per the Phase 1 policies).
// AI calls go through the Workers AI binding (env.AI) when bound. Each AI
// call is one replaceable function (aiText / aiJson below); when the binding
// is absent or its output is unusable, deterministic heuristic fallbacks
// keep the features working and label their output "heuristic-fallback".
// ---------------------------------------------------------------------------
const SERVICE_KEY_ENV = "SUPABASE_SERVICE_ROLE_KEY";
const DEFAULT_AI_MODEL = "@cf/meta/llama-3.1-8b-fast-v2";
const MAX_AGENT_PAYLOAD_BYTES = 64 * 1024;
const MAX_AGENT_SOURCES = 25;
const ENTRY_DOMAINS = new Set(["technology", "industry", "policy", "other"]);
const CHECK_STATUSES = new Set(["unchecked", "supports", "contradicts", "unclear", "unreachable"]);

function supabaseBase(env) {
  if (!env.SUPABASE_URL) return null;
  let base;
  try { base = new URL(String(env.SUPABASE_URL).trim()); } catch { return null; }
  if (base.protocol !== "https:" || base.hostname !== "bimmfmydbmooarobilsq.supabase.co" || base.pathname !== "/") return null;
  return base;
}

// Minimal PostgREST client. Returns { ok, status, data }; never throws on
// an HTTP error status.
async function supabaseRest(env, { table, method = "GET", query = "", key, token, body, schema = "executive", prefer }) {
  const base = supabaseBase(env);
  if (!base || !key) return { ok: false, status: 0, data: null };
  const cleanKey = String(key).trim();
  const headers = { apikey: cleanKey, authorization: "Bearer " + (token || cleanKey) };
  if (schema !== "public") headers[method === "GET" ? "accept-profile" : "content-profile"] = schema;
  // Workers supports only "follow" and "manual" redirect policies; "error"
  // throws before any request is sent (see WORKER_AUTH_REPAIR_20261126.md).
  const init = { method, headers, redirect: "manual" };
  if (body !== undefined) {
    headers["content-type"] = "application/json";
    headers.prefer = prefer || "return=representation";
    init.body = JSON.stringify(body);
  }
  try {
    const res = await fetchWithTimeout(new URL("/rest/v1/" + table + (query ? "?" + query : ""), base), init);
    const text = await res.text();
    let data = null;
    if (text) { try { data = JSON.parse(text); } catch { data = null; } }
    return { ok: res.ok, status: res.status, data };
  } catch {
    return { ok: false, status: 0, data: null };
  }
}

const serviceRest = (env, opts) => supabaseRest(env, { ...opts, key: env[SERVICE_KEY_ENV] });
const memberRest = (env, token, opts) => supabaseRest(env, { ...opts, key: env.SUPABASE_PUBLISHABLE_KEY, token });
// PostgREST RPC in the executive schema (migration step 27 functions).
const serviceRpc = (env, fn, args) => serviceRest(env, { table: "rpc/" + fn, method: "POST", body: args });

// Capability gates are server-enforced for every filing path: the flag
// in executive.agents.capabilities must be exactly true. Owner directive
// 2026-12-17: no agent is read-only — migration step 29 grants every
// active agent the baseline write set (knowledge_entry,
// research_submission, browser_direct, browser_request, memory,
// application_submissions), the column default and console registration
// give new agents the same set, and tools/list only advertises tools
// the calling agent can actually use. What an agent writes is scoped by
// its role and the user's direction; money/publish checkpoints are
// unchanged (application recording never submits or pays externally,
// state-changing browser work requires owner approval).
function agentCapable(agent, flag) {
  const caps = agent && agent.capabilities && typeof agent.capabilities === "object" ? agent.capabilities : {};
  return caps[flag] === true;
}

// Optional client idempotency key for the multi-row filing paths. A
// retry with the same key resumes/replays the original filing instead
// of duplicating it (partial unique indexes, migration step 27).
// Returns the key, null when absent, undefined when present-but-invalid.
function idempotencyKey(p) {
  if (p.idempotency_key == null) return null;
  if (typeof p.idempotency_key !== "string"
      || !/^[A-Za-z0-9][A-Za-z0-9._:-]{7,199}$/.test(p.idempotency_key)) return undefined;
  return p.idempotency_key;
}

// Bump the agent submission counter atomically (step-27 RPC). Falls
// back to the old read-then-write PATCH only when the RPC is absent
// (404, migration not applied yet); any other failure is reported,
// never silently retried into a double count.
async function bumpSubmissionCount(env, agent) {
  const rpc = await serviceRpc(env, "increment_agent_submissions", { p_agent_id: agent.id });
  if (rpc.ok && typeof rpc.data === "number") return { ok: true, count: rpc.data, status: rpc.status };
  if (rpc.status !== 404) return { ok: false, count: (agent.submission_count ?? 0) + 1, status: rpc.status };
  const count = (agent.submission_count ?? 0) + 1;
  const res = await serviceRest(env, { table: "agents", method: "PATCH", query: "id=" + eq(agent.id), body: { submission_count: count, last_submission_at: new Date().toISOString() } });
  return { ok: res.ok, count, status: res.status };
}

async function sha256Hex(text) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, "0")).join("");
}

async function readJson(request, maxBytes) {
  const declared = request.headers.get("content-length");
  if (declared && /^\d+$/.test(declared) && Number(declared) > maxBytes) return { error: json({ error: "Payload too large" }, 413) };
  // Stream with a hard cap: never buffer an unbounded body before the 413.
  let text = "";
  if (request.body && typeof request.body.getReader === "function") {
    const reader = request.body.getReader();
    const decoder = new TextDecoder();
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) { try { await reader.cancel(); } catch { /* already closed */ } return { error: json({ error: "Payload too large" }, 413) }; }
      text += decoder.decode(value, { stream: true });
    }
    text += decoder.decode();
  } else {
    text = await request.text();
    if (new TextEncoder().encode(text).length > maxBytes) return { error: json({ error: "Payload too large" }, 413) };
  }
  try { return { value: JSON.parse(text) }; }
  catch { return { error: json({ error: "Request body must be JSON" }, 400) }; }
}

const isStr = (v, max) => typeof v === "string" && v.length <= max;
const round2 = (n) => Math.round(n * 100) / 100;
const clampScore = (n) => Math.min(100, Math.max(0, Number.isFinite(n) ? n : 0));
const eq = (v) => "eq." + encodeURIComponent(v);

// Registry rows may carry a non-Workers-AI model name (the source default
// is a Gemini name); only @cf/ names are passed to the binding directly.
function workersAiModel(configured) {
  return typeof configured === "string" && configured.startsWith("@cf/") ? configured : DEFAULT_AI_MODEL;
}

// The one replaceable Workers AI call. Returns the model's text, or null
// when the binding is absent or the call fails — callers fall back.
async function aiText(env, { model, messages, temperature = 0.2, maxTokens = 1024 }) {
  if (!env.AI || typeof env.AI.run !== "function") return null;
  try {
    const result = await withTimeout(env.AI.run(model, { messages, temperature, max_tokens: maxTokens }), 30000, "Workers AI");
    const text = typeof result === "string" ? result : result?.response;
    return typeof text === "string" && text.trim() ? text : null;
  } catch { return null; }
}

async function aiJson(env, opts) {
  const text = await aiText(env, opts);
  if (!text) return null;
  const start = text.indexOf("{"), end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try { return JSON.parse(text.slice(start, end + 1)); } catch { return null; }
}

// --- Agent authentication (shared by the agent filing routes) -------------
// A registered agent authenticates with its bearer key: the SHA-256 hash is
// matched against executive.agents.api_key_hash. Only active agents may
// file; paused/revoked agents are refused with 403.
async function authenticateAgent(request, env) {
  const header = request.headers.get("authorization") || "";
  const match = /^Bearer\s+([^\s]+)$/i.exec(header);
  if (!match) return { error: json({ error: "Authentication required" }, 401) };
  if (!env[SERVICE_KEY_ENV]) return { error: json({ error: "Agent access has not been configured" }, 503) };
  const hash = await sha256Hex(match[1]);
  const found = await serviceRest(env, { table: "agents", query: "api_key_hash=" + eq(hash) + "&select=id,name,status,submission_count,capabilities" });
  if (!found.ok) return { error: json({ error: "Agent lookup unavailable" }, 503) };
  const agent = Array.isArray(found.data) ? found.data[0] : null;
  if (!agent) return { error: json({ error: "Invalid agent key" }, 401) };
  if (agent.status !== "active") return { error: json({ error: "Agent is not active" }, 403) };
  return { agent };
}

// --- Agent submission API (mirrors POST /api/agent/research) ---------------
// Capability-gated: capabilities.research_submission must be true.
// owner_id is derived server-side from the single active owner
// membership — a client-supplied owner_id is never honoured (it let an
// agent attribute entries to an arbitrary user). Partial-write safety:
// with an idempotency_key a retry resumes the original entry and
// inserts only the missing sources; without one, a sources failure
// rolls the entry back so a plain retry starts clean.
async function deriveOwnerId(env) {
  const res = await serviceRest(env, { table: "executive_memberships", schema: "public",
    query: "role=eq.owner&active=eq.true&select=user_id" });
  if (!res.ok || !Array.isArray(res.data)) return { ok: false, ownerId: null };
  // Exactly one active owner is the derivation source; anything else
  // files ownerless (member-readable, manage-updatable) and says so.
  return { ok: true, ownerId: res.data.length === 1 ? res.data[0].user_id : null };
}

async function agentResearch(request, env) {
  const auth = await authenticateAgent(request, env);
  if (auth.error) return auth.error;
  const agent = auth.agent;
  if (!agentCapable(agent, "research_submission")) return json({ error: "Agent does not have the research_submission capability" }, 403);

  const parsed = await readJson(request, MAX_AGENT_PAYLOAD_BYTES);
  if (parsed.error) return parsed.error;
  const p = parsed.value;
  const bad = (msg) => json({ error: msg }, 400);
  if (!p || typeof p !== "object" || Array.isArray(p)) return bad("Payload must be a JSON object");
  if (!isStr(p.title, 300) || !p.title.trim()) return bad("title is required");
  if (p.topic != null && !isStr(p.topic, 200)) return bad("topic is too long");
  const topic = p.topic?.trim() || null;
  const growthTopic = topic === "ifund-funding-scout" || topic === "ifund-marketing-progress";
  if (agentCapable(agent, "ifund_marketing_only") && topic !== "ifund-marketing-progress") {
    return json({ error: "This agent can only file IFund marketing progress" }, 403);
  }
  if (p.summary != null && !isStr(p.summary, 5000)) return bad("summary is too long");
  if (p.body != null && !isStr(p.body, 20000)) return bad("body is too long");
  const domain = p.domain ?? "other";
  if (!ENTRY_DOMAINS.has(domain)) return bad("domain is not recognised");
  const idemKey = idempotencyKey(p);
  if (idemKey === undefined) return bad("idempotency_key must be 8-200 chars of [A-Za-z0-9._:-]");
  const sources = p.sources ?? [];
  if (!Array.isArray(sources) || sources.length > MAX_AGENT_SOURCES) return bad("sources must be an array of at most " + MAX_AGENT_SOURCES);
  for (const s of sources) {
    if (!s || typeof s !== "object" || !isStr(s.title, 300) || !s.title.trim()) return bad("each source requires a title");
    if (s.url != null) {
      if (!isStr(s.url, 2000)) return bad("source url is too long");
      let u; try { u = new URL(s.url); } catch { return bad("source url is invalid"); }
      if (!["http:", "https:"].includes(u.protocol)) return bad("source url must be http(s)");
    }
    if (s.publisher != null && !isStr(s.publisher, 200)) return bad("source publisher is too long");
    if (s.published_date != null && !/^\d{4}-\d{2}-\d{2}$/.test(s.published_date)) return bad("source published_date must be YYYY-MM-DD");
    if (s.source_type != null && !isStr(s.source_type, 100)) return bad("source source_type is too long");
    if (s.excerpt != null && !isStr(s.excerpt, 5000)) return bad("source excerpt is too long");
    if (s.credibility_note != null && !isStr(s.credibility_note, 2000)) return bad("source credibility_note is too long");
  }

  const derived = await deriveOwnerId(env);
  if (!derived.ok) return json({ error: "Owner derivation unavailable" }, 502);
  const ownerId = derived.ownerId;
  if (growthTopic && !ownerId) return json({ error: "Exactly one active executive owner is required for private growth findings" }, 409);

  const sourceRows = (entryId) => sources.map(s => ({
    entry_id: entryId, owner_id: ownerId, title: s.title.trim(),
    url: s.url ?? null, publisher: s.publisher ?? null,
    published_date: s.published_date ?? null, source_type: s.source_type ?? "other",
    excerpt: s.excerpt ?? null, credibility_note: s.credibility_note ?? null,
  }));

  // Resume/replay: an earlier attempt with this key already filed the
  // entry. Insert only the sources it is missing (matched by
  // title+url multiset); a complete filing replays without touching
  // the counters again.
  const resumeEntry = async (entry) => {
    if ((growthTopic || entry.topic === "ifund-funding-scout" || entry.topic === "ifund-marketing-progress")
        && (entry.topic !== topic || !ownerId || entry.owner_id !== ownerId)) {
      return json({ error: "Idempotency key is already bound to another research scope" }, 409);
    }
    const existingRes = await serviceRest(env, { table: "research_sources",
      query: "entry_id=" + eq(entry.id) + "&select=title,url" });
    if (!existingRes.ok) return json({ error: "Could not load the existing entry sources", entry_id: entry.id, partial: true }, 502);
    const have = new Map();
    for (const r of Array.isArray(existingRes.data) ? existingRes.data : []) {
      const k = r.title + "\n" + (r.url || "");
      have.set(k, (have.get(k) || 0) + 1);
    }
    const missing = sourceRows(entry.id).filter(r => {
      const k = r.title + "\n" + (r.url || "");
      const n = have.get(k) || 0;
      if (n > 0) { have.set(k, n - 1); return false; }
      return true;
    });
    if (!missing.length) {
      return json({ id: entry.id, status: entry.status || "pending", agent: agent.name,
        owner_id: entry.owner_id ?? ownerId, idempotent_replay: true }, 200);
    }
    const srcRes = await serviceRest(env, { table: "research_sources", method: "POST", body: missing });
    if (!srcRes.ok) return json({ error: "Entry filed but its sources could not be stored; retry with the same idempotency_key", entry_id: entry.id, partial: true, idempotent_replay: true }, 502);
    const bump = await bumpSubmissionCount(env, agent);
    return json({ id: entry.id, status: entry.status || "pending", agent: agent.name,
      owner_id: entry.owner_id ?? ownerId, submission_count: bump.count,
      counters_updated: bump.ok, idempotent_replay: true, resumed: true }, 201);
  };

  if (idemKey) {
    const existingRes = await serviceRest(env, { table: "research_entries",
      query: "agent_id=" + eq(agent.id) + "&idempotency_key=" + eq(idemKey) + "&select=id,status,owner_id,topic&limit=1" });
    if (!existingRes.ok) return json({ error: "Idempotency lookup unavailable" }, 502);
    const existing = Array.isArray(existingRes.data) ? existingRes.data[0] : null;
    if (existing) return resumeEntry(existing);
  }

  const entryRes = await serviceRest(env, { table: "research_entries", method: "POST", body: {
    title: p.title.trim(), topic, domain,
    summary: p.summary ?? null, body: p.body ?? null,
    owner_id: ownerId, agent_id: agent.id, agent_name: agent.name, status: "pending",
    ...(idemKey ? { idempotency_key: idemKey } : {}),
  } });
  if (!entryRes.ok || !Array.isArray(entryRes.data) || !entryRes.data[0]) {
    // Unique (agent_id, idempotency_key) race: the concurrent attempt
    // won; resume/replay its entry instead of duplicating.
    if (idemKey && entryRes.status === 409) {
      const again = await serviceRest(env, { table: "research_entries",
        query: "agent_id=" + eq(agent.id) + "&idempotency_key=" + eq(idemKey) + "&select=id,status,owner_id,topic&limit=1" });
      const winner = again.ok && Array.isArray(again.data) ? again.data[0] : null;
      if (winner) return resumeEntry(winner);
    }
    return json({ error: "Could not file the research entry" }, 502);
  }
  const entry = entryRes.data[0];
  if (sources.length) {
    const srcRes = await serviceRest(env, { table: "research_sources", method: "POST", body: sourceRows(entry.id) });
    if (!srcRes.ok) {
      if (idemKey) {
        return json({ error: "Entry filed but its sources could not be stored; retry with the same idempotency_key", entry_id: entry.id, partial: true }, 502);
      }
      // No key to resume with: roll the entry back so a retry is clean.
      const del = await serviceRest(env, { table: "research_entries", method: "DELETE", query: "id=" + eq(entry.id) });
      return json({ error: "Entry filed but its sources could not be stored", entry_id: entry.id, partial: true, rolled_back: del.ok }, 502);
    }
  }
  const bump = await bumpSubmissionCount(env, agent);
  return json({ id: entry.id, status: "pending", agent: agent.name, owner_id: ownerId,
    submission_count: bump.count, counters_updated: bump.ok,
    ...(idemKey ? { idempotent_replay: false } : {}) }, 201);
}


// --- Agent knowledge entry (POST /v1/agent/knowledge) ---------------------
// The autonomous filing path: a registered agent enters a researched
// finding into the executive knowledge base herself, end-to-end, with no
// human in the loop. The write mirrors the recording contract's shapes
// (public.executive_record_finding / executive_record_artifact): the source
// is deduplicated by URL in executive.sources, the finding lands in
// executive.knowledge linked to that source, a public.executive_research
// artifact row is written (deduplicated by source_url), and an audit row
// records the filing.
//
// Verification honesty: a finding is recorded as verified ONLY when the
// payload claims "source-checked" AND carries a source_url to check
// against. Anything else is filed unverified — knowledge.verification
// "reported", executive_research.verified false. The default is always
// unverified.
const KNOWLEDGE_VERIFICATIONS = new Set(["unverified", "source-checked"]);

async function agentKnowledge(request, env) {
  const auth = await authenticateAgent(request, env);
  if (auth.error) return auth.error;
  const agent = auth.agent;
  if (!agentCapable(agent, "knowledge_entry")) return json({ error: "Agent does not have the knowledge_entry capability" }, 403);

  const parsed = await readJson(request, MAX_AGENT_PAYLOAD_BYTES);
  if (parsed.error) return parsed.error;
  const p = parsed.value;
  const bad = (msg) => json({ error: msg }, 400);
  if (!p || typeof p !== "object" || Array.isArray(p)) return bad("Payload must be a JSON object");
  if (!isStr(p.department, 100) || !p.department.trim()) return bad("department is required");
  if (!isStr(p.topic, 200) || !p.topic.trim()) return bad("topic is required");
  if (!isStr(p.title, 300) || !p.title.trim()) return bad("title is required");
  if (!isStr(p.summary, 5000) || !p.summary.trim()) return bad("summary is required");
  let sourceUrl = null;
  if (p.source_url != null) {
    if (!isStr(p.source_url, 2000)) return bad("source_url is too long");
    let u; try { u = new URL(p.source_url); } catch { return bad("source_url is invalid"); }
    if (!["http:", "https:"].includes(u.protocol)) return bad("source_url must be http(s)");
    sourceUrl = p.source_url;
  }
  if (p.source_name != null && !isStr(p.source_name, 300)) return bad("source_name is too long");
  const claimed = p.verification ?? "unverified";
  if (!KNOWLEDGE_VERIFICATIONS.has(claimed)) return bad("verification must be unverified or source-checked");
  const idemKey = idempotencyKey(p);
  if (idemKey === undefined) return bad("idempotency_key must be 8-200 chars of [A-Za-z0-9._:-]");

  // The honesty rule: no source to check against, no verified filing.
  const verified = claimed === "source-checked" && sourceUrl !== null;
  const knowledgeVerification = verified ? "verified" : "reported";
  const now = new Date().toISOString();

  // Partial-write safety: with an idempotency_key, a retry finds the
  // knowledge row the earlier attempt filed and resumes from the
  // research-artifact step instead of duplicating the finding.
  let knowledge = null;
  let replayed = false;
  if (idemKey) {
    const existingRes = await serviceRest(env, { table: "knowledge",
      query: "agent_id=" + eq(agent.id) + "&idempotency_key=" + eq(idemKey) + "&select=id,source_id,verification&limit=1" });
    if (!existingRes.ok) return json({ error: "Idempotency lookup unavailable" }, 502);
    knowledge = Array.isArray(existingRes.data) ? existingRes.data[0] : null;
    replayed = !!knowledge;
  }

  // 1. The source, deduplicated by URL (the recording contract's rule).
  let sourceId = knowledge ? knowledge.source_id : null;
  if (!knowledge && sourceUrl) {
    const existing = await serviceRest(env, { table: "sources", query: "url=" + eq(sourceUrl) + "&select=id" });
    if (!existing.ok) return json({ error: "Source lookup unavailable" }, 502);
    const foundSource = Array.isArray(existing.data) ? existing.data[0] : null;
    if (foundSource) {
      sourceId = foundSource.id;
    } else {
      const srcRes = await serviceRest(env, { table: "sources", method: "POST", body: {
        title: p.source_name?.trim() || p.title.trim(), url: sourceUrl,
        publisher: p.source_name?.trim() || null, source_type: "web",
      } });
      if (srcRes.ok && Array.isArray(srcRes.data) && srcRes.data[0]) {
        sourceId = srcRes.data[0].id;
      } else if (srcRes.status === 409) {
        // sources.url unique race: the concurrent filing won; reuse it.
        const again = await serviceRest(env, { table: "sources", query: "url=" + eq(sourceUrl) + "&select=id" });
        const winner = again.ok && Array.isArray(again.data) ? again.data[0] : null;
        if (!winner) return json({ error: "Could not store the source" }, 502);
        sourceId = winner.id;
      } else {
        return json({ error: "Could not store the source" }, 502);
      }
    }
  }

  // 2. The knowledge entry itself, linked to its source and agent.
  if (!knowledge) {
    const knowRes = await serviceRest(env, { table: "knowledge", method: "POST", body: {
      department: p.department.trim(), topic: p.topic.trim(), title: p.title.trim(),
      summary: p.summary.trim(), body: null, source_id: sourceId,
      verification: knowledgeVerification, confidence: null, tags: [],
      agent_id: agent.id, ...(idemKey ? { idempotency_key: idemKey } : {}),
    } });
    if (!knowRes.ok || !Array.isArray(knowRes.data) || !knowRes.data[0]) {
      if (idemKey && knowRes.status === 409) {
        const again = await serviceRest(env, { table: "knowledge",
          query: "agent_id=" + eq(agent.id) + "&idempotency_key=" + eq(idemKey) + "&select=id,source_id,verification&limit=1" });
        knowledge = again.ok && Array.isArray(again.data) ? again.data[0] : null;
        if (knowledge) { replayed = true; sourceId = knowledge.source_id; }
      }
      if (!knowledge) return json({ error: "Could not file the knowledge entry" }, 502);
    } else {
      knowledge = knowRes.data[0];
    }
  }

  // 3. The research artifact row, deduplicated by source_url: re-filing a
  // source refreshes the existing row instead of duplicating it.
  const provenance = {
    filed_by: agent.name, agent_id: agent.id, endpoint: "/v1/agent/knowledge",
    department: p.department.trim(), topic: p.topic.trim(),
    source_name: p.source_name?.trim() || null, claimed_verification: claimed,
  };
  let researchId = null;
  let deduped = false;
  if (sourceUrl) {
    const existing = await serviceRest(env, { table: "executive_research", schema: "public", query: "source_url=" + eq(sourceUrl) + "&select=id,verified" });
    if (!existing.ok) return json({ error: "Research lookup unavailable", knowledge_id: knowledge.id, partial: true }, 502);
    const foundResearch = Array.isArray(existing.data) ? existing.data[0] : null;
    if (foundResearch) {
      deduped = true;
      researchId = foundResearch.id;
      // Never let a later unverified re-filing downgrade or overwrite a
      // verified record for the same source (baseline write access means
      // any agent can re-file a source another agent verified).
      if (verified || foundResearch.verified !== true) {
        const upd = await serviceRest(env, { table: "executive_research", schema: "public", method: "PATCH", query: "id=" + eq(researchId), body: {
          title: p.title.trim(), summary: p.summary.trim(), verified, provenance, retrieved_at: now, updated_at: now,
        } });
        if (!upd.ok) return json({ error: "Could not refresh the existing research record", knowledge_id: knowledge.id, research_id: researchId, partial: true }, 502);
      }
    }
  }
  if (!researchId) {
    const resRes = await serviceRest(env, { table: "executive_research", schema: "public", method: "POST", body: {
      title: p.title.trim(), kind: sourceUrl ? "source" : "reference",
      source_url: sourceUrl, summary: p.summary.trim(), verified, provenance,
      retrieved_at: sourceUrl ? now : null,
    } });
    if (!resRes.ok || !Array.isArray(resRes.data) || !resRes.data[0]) {
      if (idemKey) return json({ error: "Knowledge filed but its research record could not be stored; retry with the same idempotency_key", knowledge_id: knowledge.id, partial: true }, 502);
      if (!replayed) {
        // No key to resume with: roll the knowledge row back so a
        // plain retry does not duplicate the finding. The source row
        // stays — it is deduplicated by URL and harmless to reuse.
        const del = await serviceRest(env, { table: "knowledge", method: "DELETE", query: "id=" + eq(knowledge.id) });
        return json({ error: "Knowledge filed but its research record could not be stored", knowledge_id: knowledge.id, partial: true, rolled_back: del.ok }, 502);
      }
      return json({ error: "Knowledge filed but its research record could not be stored", knowledge_id: knowledge.id, partial: true }, 502);
    }
    researchId = resRes.data[0].id;
  }

  // 4. Audit trail and agent counters — best effort for the write, but
  // never silent: the response reports whether each one landed, so a
  // caller can see a missing audit row instead of assuming it exists
  // (a live filing on 2026-11-30 wrote its knowledge + research rows
  // while its audit insert failed without a trace). On an idempotent
  // replay the audit row and counter from the original filing stand:
  // neither is written/bumped a second time.
  let auditRes = { ok: true, status: 200 };
  if (replayed) {
    const prior = await serviceRest(env, { table: "audit_log",
      query: "target_id=" + eq(knowledge.id) + "&action=eq.record_finding&select=id&limit=1" });
    if (!prior.ok || !Array.isArray(prior.data) || !prior.data[0]) {
      auditRes = await serviceRest(env, { table: "audit_log", method: "POST", body: {
        actor: agent.name, action: "record_finding", target: p.title.trim(),
        target_type: "knowledge", target_id: knowledge.id, result: "ok",
        detail: { verification: knowledgeVerification, via: "/v1/agent/knowledge", research_id: researchId, deduped, resumed: true },
      } });
    }
  } else {
    auditRes = await serviceRest(env, { table: "audit_log", method: "POST", body: {
      actor: agent.name, action: "record_finding", target: p.title.trim(),
      target_type: "knowledge", target_id: knowledge.id, result: "ok",
      detail: { verification: knowledgeVerification, via: "/v1/agent/knowledge", research_id: researchId, deduped },
    } });
  }
  const bump = replayed
    ? { ok: true, count: agent.submission_count ?? 0, status: 200 }
    : await bumpSubmissionCount(env, agent);

  return json({ knowledge_id: knowledge.id, research_id: researchId, deduped, verified, verification: knowledgeVerification, agent: agent.name, submission_count: bump.count, audit_stored: auditRes.ok, audit_status: auditRes.status, audit_error: auditRes.ok ? null : "audit write failed (status " + auditRes.status + ")", counters_updated: bump.ok, counters_status: bump.status, ...(idemKey ? { idempotent_replay: replayed } : {}) }, replayed ? 200 : 201);
}

// --- Agent memory deck (POST /v1/agent/memory[/list|/search]) --------------
// The shared memory behind docs/agent-memory-deck.html: facts, numbers,
// decisions, people, quotes and ideas in executive.agent_memory_entries.
// The owner manages entries from the deck under her own JWT (RLS is
// manage-only); a memory-capable agent adds and recalls them here through
// the service role. The capability flag IS a server-enforced gate (unlike
// the step-21 skill registry flags): no capabilities.memory, no memory.
// Agents may add, list and search — never update or delete; correcting or
// removing an entry is the owner's call in the deck.
const MEMORY_KINDS = new Set(["fact", "number", "decision", "person", "quote", "idea"]);
const MEMORY_SELECT = "id,kind,title,detail,source,created_by,created_by_agent_id,created_via,created_at,updated_at";

const memoryCapable = (agent) => agentCapable(agent, "memory");

async function memoryPreamble(request, env) {
  const auth = await authenticateAgent(request, env);
  if (auth.error) return { error: auth.error };
  if (!memoryCapable(auth.agent)) return { error: json({ error: "Agent does not have the memory capability" }, 403) };
  const parsed = await readJson(request, MAX_AGENT_PAYLOAD_BYTES);
  if (parsed.error) return { error: parsed.error };
  const p = parsed.value;
  if (!p || typeof p !== "object" || Array.isArray(p)) return { error: json({ error: "Payload must be a JSON object" }, 400) };
  return { agent: auth.agent, p };
}

// Optional kind filter shared by list/search: returns the normalized kind,
// null when absent, or undefined when present-but-invalid.
function memoryKind(p) {
  if (p.kind == null) return null;
  if (typeof p.kind !== "string") return undefined;
  const kind = p.kind.trim().toLowerCase();
  return MEMORY_KINDS.has(kind) ? kind : undefined;
}

function memoryLimit(p) {
  if (p.limit == null) return 50;
  const n = Number(p.limit);
  if (!Number.isFinite(n)) return 50;
  return Math.min(100, Math.max(1, Math.trunc(n)));
}

async function agentMemoryAdd(request, env) {
  const pre = await memoryPreamble(request, env);
  if (pre.error) return pre.error;
  const { agent, p } = pre;
  const bad = (msg) => json({ error: msg }, 400);
  const kind = memoryKind(p);
  if (!kind) return bad("kind must be one of fact, number, decision, person, quote, idea");
  if (!isStr(p.title, 300) || !p.title.trim()) return bad("title is required");
  if (p.detail != null && !isStr(p.detail, 5000)) return bad("detail is too long");
  if (p.source != null && !isStr(p.source, 300)) return bad("source is too long");
  const idemKey = idempotencyKey(p);
  if (idemKey === undefined) return bad("idempotency_key must be 8-200 chars of [A-Za-z0-9._:-]");

  if (idemKey) {
    const existingRes = await serviceRest(env, { table: "agent_memory_entries",
      query: "created_by_agent_id=" + eq(agent.id) + "&idempotency_key=" + eq(idemKey) + "&select=" + MEMORY_SELECT + "&limit=1" });
    if (!existingRes.ok) return json({ error: "Idempotency lookup unavailable" }, 502);
    const existing = Array.isArray(existingRes.data) ? existingRes.data[0] : null;
    if (existing) return json({ entry: existing, agent: agent.name, idempotent_replay: true }, 200);
  }

  const res = await serviceRest(env, { table: "agent_memory_entries", method: "POST", body: {
    kind, title: p.title.trim(), detail: p.detail ?? "",
    source: p.source?.trim() || null,
    created_by: null, created_by_agent_id: agent.id, created_via: "agent_mcp",
    ...(idemKey ? { idempotency_key: idemKey } : {}),
  } });
  if (!res.ok || !Array.isArray(res.data) || !res.data[0]) {
    if (idemKey && res.status === 409) {
      const again = await serviceRest(env, { table: "agent_memory_entries",
        query: "created_by_agent_id=" + eq(agent.id) + "&idempotency_key=" + eq(idemKey) + "&select=" + MEMORY_SELECT + "&limit=1" });
      const winner = again.ok && Array.isArray(again.data) ? again.data[0] : null;
      if (winner) return json({ entry: winner, agent: agent.name, idempotent_replay: true }, 200);
    }
    return json({ error: "Could not store the memory entry" }, 502);
  }
  const entry = res.data[0];
  // Best-effort audit, never silent (same rule as agentKnowledge).
  const auditRes = await serviceRest(env, { table: "audit_log", method: "POST", body: {
    actor: agent.name, action: "add_memory_entry", target: entry.title,
    target_type: "agent_memory_entry", target_id: entry.id, result: "ok",
    detail: { kind, via: "/v1/agent/memory" },
  } });
  return json({ entry, agent: agent.name, audit_stored: auditRes.ok, audit_status: auditRes.status, audit_error: auditRes.ok ? null : "audit write failed (status " + auditRes.status + ")", ...(idemKey ? { idempotent_replay: false } : {}) }, 201);
}

async function agentMemoryList(request, env) {
  const pre = await memoryPreamble(request, env);
  if (pre.error) return pre.error;
  const { p } = pre;
  const kind = memoryKind(p);
  if (kind === undefined) return json({ error: "kind must be one of fact, number, decision, person, quote, idea" }, 400);
  let query = "select=" + MEMORY_SELECT + "&order=created_at.desc&limit=" + memoryLimit(p);
  if (kind) query += "&kind=" + eq(kind);
  const res = await serviceRest(env, { table: "agent_memory_entries", query });
  if (!res.ok) return json({ error: "Could not list memory entries" }, 502);
  const entries = Array.isArray(res.data) ? res.data : [];
  return json({ entries, count: entries.length });
}

async function agentMemorySearch(request, env) {
  const pre = await memoryPreamble(request, env);
  if (pre.error) return pre.error;
  const { p } = pre;
  const bad = (msg) => json({ error: msg }, 400);
  if (!isStr(p.query, 200) || !p.query.trim()) return bad("query is required");
  const kind = memoryKind(p);
  if (kind === undefined) return bad("kind must be one of fact, number, decision, person, quote, idea");
  // Strip PostgREST or=() syntax and ilike wildcards so the query can only
  // ever be a literal substring search, never filter injection.
  const cleaned = p.query.replace(/[,()*%_\\]/g, "").trim();
  if (!cleaned) return bad("query has no searchable characters");
  const pattern = encodeURIComponent(cleaned);
  let query = "select=" + MEMORY_SELECT + "&order=created_at.desc&limit=" + memoryLimit(p)
    + "&or=(title.ilike.*" + pattern + "*,detail.ilike.*" + pattern + "*,source.ilike.*" + pattern + "*)";
  if (kind) query += "&kind=" + eq(kind);
  const res = await serviceRest(env, { table: "agent_memory_entries", query });
  if (!res.ok) return json({ error: "Could not search memory entries" }, 502);
  const entries = Array.isArray(res.data) ? res.data : [];
  return json({ entries, count: entries.length, query: cleaned });
}

// --- Application submissions (POST /v1/agent/application-submissions[/list|/search|/get]) ---
// The structured record of every grant/program application in
// executive.application_submissions (migration step 26): program,
// deadline, fee, status, submitted date, confirmation, full packet
// content, video/link, outcome, source. Deliberately NOT the memory
// deck: packets exceed its 5,000-char detail cap and deadline/fee/
// status must be queryable fields, not prose. RLS is manage-only;
// an application_submissions-capable agent records (upsert by slug,
// so status/outcome can progress) and recalls rows here through the
// service role. Agents never delete; that is the owner's call.
// Recording a submission never submits, pays, or contacts anyone —
// it only writes our own record, and only facts actually on record:
// unknown confirmations/dates stay null, never invented.
const SUBMISSION_STATUSES = new Set(["prepared", "partial", "waiver_requested", "submitted", "unknown", "skipped", "ineligible", "awarded", "declined", "closed"]);
const SUBMISSION_FEE_STATUSES = new Set(["free", "waived", "fee_required_unpaid", "fee_paid", "unknown"]);
const SUBMISSION_SELECT = "id,slug,program,funder,program_url,award_amount,currency,deadline_at,deadline_note,fee_amount,fee_status,status,submitted_on,submitted_at,confirmation,packet_source,video_url,link_url,outcome,next_action,source,created_by_agent_id,created_via,created_at,updated_at";
const MAX_SUBMISSION_PAYLOAD_BYTES = 256 * 1024;

const submissionsCapable = (agent) => agentCapable(agent, "application_submissions");

async function submissionsPreamble(request, env) {
  const auth = await authenticateAgent(request, env);
  if (auth.error) return { error: auth.error };
  if (!submissionsCapable(auth.agent)) return { error: json({ error: "Agent does not have the application_submissions capability" }, 403) };
  const parsed = await readJson(request, MAX_SUBMISSION_PAYLOAD_BYTES);
  if (parsed.error) return { error: parsed.error };
  const p = parsed.value;
  if (!p || typeof p !== "object" || Array.isArray(p)) return { error: json({ error: "Payload must be a JSON object" }, 400) };
  return { agent: auth.agent, p };
}

function submissionStatus(p) {
  if (p.status == null) return null;
  if (typeof p.status !== "string") return undefined;
  const status = p.status.trim().toLowerCase();
  return SUBMISSION_STATUSES.has(status) ? status : undefined;
}

async function agentSubmissionRecord(request, env) {
  const pre = await submissionsPreamble(request, env);
  if (pre.error) return pre.error;
  const { agent, p } = pre;
  const bad = (msg) => json({ error: msg }, 400);
  if (!isStr(p.slug, 120) || !/^[a-z0-9][a-z0-9-]*$/.test(p.slug)) return bad("slug must be lowercase letters, digits and hyphens");
  if (!isStr(p.program, 300) || !p.program.trim()) return bad("program is required");
  const rawStatus = submissionStatus(p);
  if (rawStatus === undefined) return bad("status is not recognised");
  const status = rawStatus ?? "prepared";
  const feeStatus = p.fee_status == null ? "unknown" : String(p.fee_status).trim().toLowerCase();
  if (!SUBMISSION_FEE_STATUSES.has(feeStatus)) return bad("fee_status is not recognised");
  for (const [field, max] of [["funder", 300], ["program_url", 2000], ["deadline_note", 500],
      ["confirmation", 2000], ["packet_source", 500], ["video_url", 2000], ["link_url", 2000],
      ["outcome", 2000], ["next_action", 2000], ["source", 500]]) {
    if (p[field] != null && !isStr(p[field], max)) return bad(field + " is too long");
  }
  if (p.packet_content != null && !isStr(p.packet_content, 120000)) return bad("packet_content is too long");
  for (const field of ["award_amount", "fee_amount"]) {
    if (p[field] != null && (typeof p[field] !== "number" || !Number.isFinite(p[field]) || p[field] < 0)) return bad(field + " must be a non-negative number");
  }
  if (p.currency != null && (typeof p.currency !== "string" || !/^[A-Za-z]{3}$/.test(p.currency))) return bad("currency must be a 3-letter code");
  if (p.submitted_on != null && (typeof p.submitted_on !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(p.submitted_on) || Number.isNaN(Date.parse(p.submitted_on + "T00:00:00Z")) || new Date(p.submitted_on + "T00:00:00Z").toISOString().slice(0,10) !== p.submitted_on)) return bad("submitted_on must be a real YYYY-MM-DD date");
  for (const field of ["deadline_at", "submitted_at"]) {
    if (p[field] != null && (typeof p[field] !== "string" || Number.isNaN(Date.parse(p[field])))) return bad(field + " must be an ISO timestamp");
  }
  const text = (v) => (typeof v === "string" && v.trim() ? v.trim() : null);
  // Merge-preserve upsert: a status-only progress update must never wipe
  // stored packet/confirmation/deadline/fee data. Fetch the existing row
  // and overwrite only fields actually present in this payload.
  const existingRes = await serviceRest(env, { table: "application_submissions",
    query: "slug=" + eq(p.slug) + "&select=*&limit=1" });
  if (!existingRes.ok) return json({ error: "Could not load the existing application submission record" }, 502);
  const existing = Array.isArray(existingRes.data) ? existingRes.data[0] : null;
  const pick = (field, value) => p[field] !== undefined ? value : (existing ? existing[field] ?? null : null);
  const row = {
    slug: p.slug, program: p.program.trim(),
    funder: pick("funder", text(p.funder)),
    program_url: pick("program_url", text(p.program_url)),
    award_amount: pick("award_amount", p.award_amount ?? null),
    currency: p.currency !== undefined ? p.currency.toUpperCase() : (existing?.currency || "USD"),
    deadline_at: pick("deadline_at", p.deadline_at ?? null),
    deadline_note: pick("deadline_note", text(p.deadline_note)),
    fee_amount: pick("fee_amount", p.fee_amount ?? null),
    fee_status: p.fee_status !== undefined ? feeStatus : (existing?.fee_status || feeStatus),
    status: p.status !== undefined ? status : (existing?.status || status),
    submitted_on: pick("submitted_on", p.submitted_on ?? null),
    submitted_at: pick("submitted_at", p.submitted_at ?? null),
    confirmation: pick("confirmation", text(p.confirmation)),
    packet_content: p.packet_content !== undefined ? p.packet_content : (existing?.packet_content ?? ""),
    packet_source: pick("packet_source", text(p.packet_source)),
    video_url: pick("video_url", text(p.video_url)),
    link_url: pick("link_url", text(p.link_url)),
    outcome: pick("outcome", text(p.outcome)),
    next_action: pick("next_action", text(p.next_action)),
    source: pick("source", text(p.source)),
    created_by_agent_id: existing?.created_by_agent_id ?? agent.id,
    created_via: existing?.created_via || "agent_mcp",
    updated_at: new Date().toISOString(),
  };
  const res = await serviceRest(env, { table: "application_submissions", method: "POST",
    query: "on_conflict=slug", prefer: "return=representation,resolution=merge-duplicates", body: row });
  if (!res.ok || !Array.isArray(res.data) || !res.data[0]) return json({ error: "Could not store the application submission record" }, 502);
  const entry = res.data[0];
  const { packet_content: _packet, ...summary } = entry;
  const auditRes = await serviceRest(env, { table: "audit_log", method: "POST", body: {
    actor: agent.name, action: "record_application_submission", target: entry.slug,
    target_type: "application_submission", target_id: entry.id, result: "ok",
    detail: { status: row.status, fee_status: row.fee_status, packet_chars: (entry.packet_content || "").length, via: "/v1/agent/application-submissions" },
  } });
  return json({ entry: summary, packet_chars: (entry.packet_content || "").length, agent: agent.name, audit_stored: auditRes.ok, audit_status: auditRes.status, audit_error: auditRes.ok ? null : "audit write failed (status " + auditRes.status + ")" }, 201);
}

function submissionSelect(p) {
  return p.include_packet === true ? SUBMISSION_SELECT + ",packet_content" : SUBMISSION_SELECT;
}

async function agentSubmissionList(request, env) {
  const pre = await submissionsPreamble(request, env);
  if (pre.error) return pre.error;
  const { p } = pre;
  const status = submissionStatus(p);
  if (status === undefined) return json({ error: "status is not recognised" }, 400);
  let query = "select=" + submissionSelect(p) + "&order=deadline_at.asc.nullslast,updated_at.desc&limit=" + memoryLimit(p);
  if (status) query += "&status=" + eq(status);
  const res = await serviceRest(env, { table: "application_submissions", query });
  if (!res.ok) return json({ error: "Could not list application submissions" }, 502);
  const entries = Array.isArray(res.data) ? res.data : [];
  return json({ entries, count: entries.length });
}

async function agentSubmissionSearch(request, env) {
  const pre = await submissionsPreamble(request, env);
  if (pre.error) return pre.error;
  const { p } = pre;
  const bad = (msg) => json({ error: msg }, 400);
  if (!isStr(p.query, 200) || !p.query.trim()) return bad("query is required");
  const status = submissionStatus(p);
  if (status === undefined) return bad("status is not recognised");
  const cleaned = p.query.replace(/[,()*%_\\]/g, "").trim();
  if (!cleaned) return bad("query has no searchable characters");
  const pattern = encodeURIComponent(cleaned);
  let query = "select=" + submissionSelect(p) + "&order=deadline_at.asc.nullslast,updated_at.desc&limit=" + memoryLimit(p)
    + "&or=(slug.ilike.*" + pattern + "*,program.ilike.*" + pattern + "*,funder.ilike.*" + pattern
    + "*,confirmation.ilike.*" + pattern + "*,packet_content.ilike.*" + pattern
    + "*,outcome.ilike.*" + pattern + "*,next_action.ilike.*" + pattern + "*,source.ilike.*" + pattern + "*)";
  if (status) query += "&status=" + eq(status);
  const res = await serviceRest(env, { table: "application_submissions", query });
  if (!res.ok) return json({ error: "Could not search application submissions" }, 502);
  const entries = Array.isArray(res.data) ? res.data : [];
  return json({ entries, count: entries.length, query: cleaned });
}

async function agentSubmissionGet(request, env) {
  const pre = await submissionsPreamble(request, env);
  if (pre.error) return pre.error;
  const { p } = pre;
  if (!isStr(p.slug, 120) || !/^[a-z0-9][a-z0-9-]*$/.test(p.slug)) return json({ error: "slug is required" }, 400);
  const res = await serviceRest(env, { table: "application_submissions",
    query: "select=" + SUBMISSION_SELECT + ",packet_content&slug=" + eq(p.slug) + "&limit=1" });
  if (!res.ok) return json({ error: "Could not read the application submission record" }, 502);
  const entry = Array.isArray(res.data) ? res.data[0] : null;
  if (!entry) return json({ error: "No application submission record for that slug" }, 404);
  return json({ entry, packet_chars: (entry.packet_content || "").length });
}

// Recent memory as chat system context, so a console chat can recall what
// the deck holds. Reads under the caller's own JWT (RLS manage-only, and
// chat already requires owner/admin). Fails soft: any error — including
// the table not existing yet before migration step 22 is applied —
// returns null and chat proceeds exactly as before.
async function memoryRecallContext(env, token) {
  try {
    const res = await memberRest(env, token, { table: "agent_memory_entries",
      query: "select=kind,title,detail,source,created_at&order=created_at.desc&limit=20" });
    if (!res.ok || !Array.isArray(res.data) || !res.data.length) return null;
    const lines = res.data.map(e => {
      const date = typeof e.created_at === "string" ? e.created_at.slice(0, 10) : "";
      const detail = typeof e.detail === "string" && e.detail ? " — " + e.detail.slice(0, 500) : "";
      const source = e.source ? " (source: " + e.source + ")" : "";
      return "- [" + e.kind + (date ? " · " + date : "") + "] " + e.title + detail + source;
    });
    return "Agent memory deck — the most recent entries the owner and agents have stored for recall. "
      + "Use them when relevant and say they come from the memory deck; they are stored notes, not verified facts.\n"
      + lines.join("\n");
  } catch { return null; }
}

// --- Browser skill (direct reads + owner-run requests) ---------------------
// Two paths, matching how Muse uses a browser:
//   Direct: the Worker opens a public page itself through the Browser Run
//     BROWSER binding (Quick Actions). No sign-in, no cookies, no
//     interaction. Public pages only. Metered, so a hard account-wide cap
//     of 480 browser-seconds per UTC day is enforced in
//     executive.browser_usage_daily -- inside the Workers Free 10-minute
//     daily allowance, so direct use can never incur a charge. (On a
//     Workers Paid plan the same cap is ~4 hours/month, still inside the
//     10 included hours.)
//   Request: the agent files a browser task (executive.browser_tasks, kind
//     'request') that the owner runs in a full browser -- signed-in
//     sessions, clicking, typing, forms, downloads. The agent polls with
//     browser_task_status; the owner completes it with
//     complete_browser_task. A request that would change state (sign in,
//     submit, pay, post, publish, delete) is flagged needs_owner_approval
//     and the executor must get the owner's go-ahead before running it.
const BROWSER_DAILY_SECONDS_CAP = 480;
const BROWSER_MAX_MARKDOWN_CHARS = 12000;
const BROWSER_QUICKACTION_TIMEOUT_MS = 15000;
const BROWSER_PRECHECK_SECONDS = 30;
const STATE_CHANGE_WORDS = ["sign in", "sign-in", "log in", "login", "submit", "pay", "payment", "purchase", "buy", "post", "publish", "delete", "upload", "checkout", "subscribe", "register", "create account", "send", "email", "message", "comment", "transfer", "edit", "cancel", "refund", "withdraw", "approve", "donate"];

function validBrowserUrl(raw) {
  let u;
  try { u = new URL(raw); } catch { return null; }
  if (!["http:", "https:"].includes(u.protocol)) return null;
  if (u.username || u.password) return null;
  if (u.port && u.port !== "80" && u.port !== "443") return null;
  const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.+$/, "");
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")
      || host === "metadata" || host === "metadata.google.internal" || (!host.includes(".") && !host.includes(":"))) return null;
  if (host.includes(":")) {
    // IPv6: only global unicast outside documentation/ULA/link-local/mapped.
    if (!/^[23]/.test(host) || host.startsWith("2001:db8")) return null;
  }
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (m) {
    const a = Number(m[1]), b = Number(m[2]);
    if (a === 0 || a === 127 || a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)
      || (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127) || (a === 198 && (b === 18 || b === 19))
      || a >= 224) return null;
  }
  return u.href;
}

function browserNeedsApproval(goal, steps) {
  const hay = ((goal || "") + " " + (Array.isArray(steps) ? steps.join(" ") : "")).toLowerCase();
  return STATE_CHANGE_WORDS.some(w => new RegExp("\\b" + w.replace(/[-]/g, "[- ]") + "\\b").test(hay));
}

const browserCapable = agentCapable;

function todayDate() { return new Date().toISOString().slice(0, 10); }

async function browserBudgetRead(env) {
  const res = await serviceRest(env, { table: "browser_usage_daily", query: "usage_date=" + eq(todayDate()) + "&select=usage_date,browser_seconds,calls" });
  if (!res.ok) return { ok: false, status: res.status };
  const row = Array.isArray(res.data) ? res.data[0] : null;
  return { ok: true, seconds: row ? row.browser_seconds || 0 : 0, calls: row ? row.calls || 0 : 0, exists: !!row };
}

// Atomic reserve (migration step 27): the pre-check seconds are added
// to today's total in one INSERT ... ON CONFLICT ... WHERE statement,
// so concurrent direct calls serialize in the database and can never
// both pass the cap or lose each other's seconds. After the call,
// settle adjusts by (actual - reserved). If the RPC is absent (404,
// migration not applied yet) this degrades to the old read-then-write
// pre-check/add — available, but the race stays open until step 27
// lands; that state is reported as budget_reserved:false.
async function browserBudgetReserve(env) {
  const usageDate = todayDate();
  const rpc = await serviceRpc(env, "reserve_browser_budget", {
    p_usage_date: usageDate, p_reserve_seconds: BROWSER_PRECHECK_SECONDS, p_cap_seconds: BROWSER_DAILY_SECONDS_CAP });
  if (rpc.ok) {
    const row = Array.isArray(rpc.data) ? rpc.data[0] : rpc.data;
    if (row && typeof row.reserved === "boolean") {
      return { ok: true, reserved: row.reserved, atomic: true, usageDate,
        seconds: row.browser_seconds || 0, calls: row.calls || 0 };
    }
    return { ok: false, status: rpc.status };
  }
  if (rpc.status !== 404) return { ok: false, status: rpc.status };
  const read = await browserBudgetRead(env);
  if (!read.ok) return { ok: false, status: read.status };
  return { ok: true, atomic: false, usageDate,
    reserved: read.seconds + BROWSER_PRECHECK_SECONDS <= BROWSER_DAILY_SECONDS_CAP,
    seconds: read.seconds, calls: read.calls, exists: read.exists };
}

async function browserBudgetSettle(env, budget, actualSeconds) {
  if (budget.atomic) {
    const rpc = await serviceRpc(env, "settle_browser_budget", {
      p_usage_date: budget.usageDate, p_delta_seconds: actualSeconds - BROWSER_PRECHECK_SECONDS });
    if (rpc.ok) {
      const row = Array.isArray(rpc.data) ? rpc.data[0] : rpc.data;
      if (row && typeof row.browser_seconds === "number") return { ok: true, seconds: row.browser_seconds };
    }
    const after = await browserBudgetRead(env);
    return { ok: false, seconds: after.ok ? after.seconds : budget.seconds + actualSeconds - BROWSER_PRECHECK_SECONDS };
  }
  // Pre-migration fallback: the old read-then-write add.
  const read = await browserBudgetRead(env);
  if (!read.ok) return { ok: false, seconds: budget.seconds + actualSeconds };
  const res = read.exists
    ? await serviceRest(env, { table: "browser_usage_daily", method: "PATCH", query: "usage_date=" + eq(budget.usageDate), body: { browser_seconds: read.seconds + actualSeconds, calls: read.calls + 1 } })
    : await serviceRest(env, { table: "browser_usage_daily", method: "POST", body: { usage_date: budget.usageDate, browser_seconds: actualSeconds, calls: 1 } });
  return { ok: res.ok, seconds: read.seconds + actualSeconds };
}

async function insertBrowserTask(env, row) {
  const res = await serviceRest(env, { table: "browser_tasks", method: "POST", body: row });
  if (!res.ok || !Array.isArray(res.data) || !res.data[0]) return null;
  return res.data[0];
}

async function updateBrowserTask(env, id, patch) {
  const res = await serviceRest(env, { table: "browser_tasks", method: "PATCH", query: "id=" + eq(id), body: { ...patch, updated_at: new Date().toISOString() } });
  return res.ok;
}

async function browserDirectPreamble(request, env, { requireBucket = false } = {}) {
  const auth = await authenticateAgent(request, env);
  if (auth.error) return { error: auth.error };
  const agent = auth.agent;
  if (!browserCapable(agent, "browser_direct")) return { error: json({ error: "Agent does not have the browser_direct capability" }, 403) };
  if (!env.BROWSER || typeof env.BROWSER.quickAction !== "function") return { error: json({ error: "Direct browser access is not configured on this Worker" }, 503) };
  if (requireBucket && !env.RESEARCH_BUCKET) return { error: json({ error: "Storage unavailable" }, 503) };
  const parsed = await readJson(request, MAX_AGENT_PAYLOAD_BYTES);
  if (parsed.error) return { error: parsed.error };
  const p = parsed.value;
  if (!p || typeof p !== "object" || Array.isArray(p)) return { error: json({ error: "Payload must be a JSON object" }, 400) };
  const url = validBrowserUrl(p.url);
  if (!url) return { error: json({ error: "url must be a public http(s) URL" }, 400) };
  const goal = typeof p.goal === "string" && p.goal.trim() ? p.goal.trim() : "Read " + url;
  if (!isStr(goal, 2000)) return { error: json({ error: "goal is too long" }, 400) };
  const budget = await browserBudgetReserve(env);
  if (!budget.ok) return { error: json({ error: "Browser budget unavailable" }, 502) };
  if (!budget.reserved) {
    return { error: json({ error: "Daily direct-browser budget reached (" + budget.seconds + "s used of " + BROWSER_DAILY_SECONDS_CAP + "s). File a browser request instead, or wait until tomorrow.", daily_seconds_used: budget.seconds, daily_seconds_cap: BROWSER_DAILY_SECONDS_CAP }, 429) };
  }
  return { agent, url, goal, budget };
}

// --- Direct browser read (POST /v1/agent/browser-read) ---------------------
// Opens a public page in a real browser and returns it as Markdown. The
// agent may claim a finding "source-checked" only for a page it actually
// read this way (or through a completed browser request).
async function browserRead(request, env) {
  const pre = await browserDirectPreamble(request, env);
  if (pre.error) return pre.error;
  const { agent, url, goal, budget } = pre;
  const task = await insertBrowserTask(env, { agent_id: agent.id, kind: "direct", url, goal, status: "running" });
  if (!task) { await browserBudgetSettle(env, budget, 0); return json({ error: "Could not record the browser task" }, 502); }
  const started = Date.now();
  let markdown = null, qaError = null, pageStatus = null;
  try {
    const res = await withTimeout(env.BROWSER.quickAction("markdown", { url, gotoOptions: { timeout: BROWSER_QUICKACTION_TIMEOUT_MS } }), BROWSER_QUICKACTION_TIMEOUT_MS + 15000, "Browser Run");
    if (!res.ok) { qaError = "Browser Run returned status " + res.status; try { await res.body?.cancel(); } catch { /* body already gone */ } }
    else {
      const raw = await res.text();
      // The markdown Quick Action answers {"success":true,"result":"<markdown>","meta":{...}}.
      let envelope = null;
      try { envelope = JSON.parse(raw); } catch { envelope = null; }
      if (envelope && typeof envelope === "object") {
        if (envelope.success === false) qaError = "Browser Run could not read the page";
        else if (typeof envelope.result === "string") { markdown = envelope.result; pageStatus = envelope.meta && typeof envelope.meta.status === "number" ? envelope.meta.status : null; }
        else markdown = raw;
      } else markdown = raw;
    }
  } catch { qaError = "Browser Run failed"; }
  const seconds = Math.max(1, Math.ceil((Date.now() - started) / 1000));
  const settled = await browserBudgetSettle(env, budget, seconds);
  const now = new Date().toISOString();
  if (qaError || markdown == null) {
    await updateBrowserTask(env, task.id, { status: "failed", error: qaError || "No content returned", browser_seconds: seconds, completed_at: now });
    return json({ error: qaError || "No content returned", task_id: task.id, browser_seconds: seconds }, 502);
  }
  const truncated = markdown.length > BROWSER_MAX_MARKDOWN_CHARS;
  const kept = truncated ? markdown.slice(0, BROWSER_MAX_MARKDOWN_CHARS) : markdown;
  const recorded = await updateBrowserTask(env, task.id, { status: "done", result_text: kept, result_summary: "Read " + url + " (" + markdown.length + " chars" + (truncated ? ", truncated to " + BROWSER_MAX_MARKDOWN_CHARS : "") + ")", browser_seconds: seconds, completed_at: now });
  return json({ task_id: task.id, url, markdown: kept, chars: markdown.length, truncated, page_status: pageStatus, browser_seconds: seconds, daily_seconds_used: settled.seconds, daily_seconds_cap: BROWSER_DAILY_SECONDS_CAP, budget_reserved: budget.atomic, task_recorded: recorded });
}

// --- Direct browser screenshot (POST /v1/agent/browser-screenshot) ---------
// Captures a public page as a PNG and stores it in R2 under
// browser-screenshots/<task-id>.png. The agent cannot see the image itself;
// it is evidence for the owner. Counts against the same daily budget.
async function browserScreenshot(request, env) {
  const pre = await browserDirectPreamble(request, env, { requireBucket: true });
  if (pre.error) return pre.error;
  const { agent, url, goal, budget } = pre;
  const task = await insertBrowserTask(env, { agent_id: agent.id, kind: "direct", url, goal, status: "running" });
  if (!task) { await browserBudgetSettle(env, budget, 0); return json({ error: "Could not record the browser task" }, 502); }
  const started = Date.now();
  let png = null, qaError = null, contentType = "image/png";
  try {
    const res = await withTimeout(env.BROWSER.quickAction("screenshot", { url, viewport: { width: 1280, height: 720 }, gotoOptions: { timeout: BROWSER_QUICKACTION_TIMEOUT_MS } }), BROWSER_QUICKACTION_TIMEOUT_MS + 15000, "Browser Run");
    if (!res.ok) { qaError = "Browser Run returned status " + res.status; try { await res.body?.cancel(); } catch { /* body already gone */ } }
    else { contentType = res.headers.get("content-type") || "image/png"; png = await res.arrayBuffer(); }
  } catch { qaError = "Browser Run failed"; }
  const seconds = Math.max(1, Math.ceil((Date.now() - started) / 1000));
  const settled = await browserBudgetSettle(env, budget, seconds);
  const now = new Date().toISOString();
  if (qaError || !png) {
    await updateBrowserTask(env, task.id, { status: "failed", error: qaError || "No image returned", browser_seconds: seconds, completed_at: now });
    return json({ error: qaError || "No image returned", task_id: task.id, browser_seconds: seconds }, 502);
  }
  const key = "browser-screenshots/" + task.id + ".png";
  try {
    await env.RESEARCH_BUCKET.put(key, png, { httpMetadata: { contentType } });
  } catch {
    await updateBrowserTask(env, task.id, { status: "failed", error: "Screenshot storage failed", browser_seconds: seconds, completed_at: now });
    return json({ error: "Screenshot storage failed", task_id: task.id, browser_seconds: seconds }, 502);
  }
  const recorded = await updateBrowserTask(env, task.id, { status: "done", r2_key: key, result_summary: "Screenshot of " + url + " (" + png.byteLength + " bytes)", browser_seconds: seconds, completed_at: now });
  return json({ task_id: task.id, url, r2_key: key, bytes: png.byteLength, browser_seconds: seconds, daily_seconds_used: settled.seconds, daily_seconds_cap: BROWSER_DAILY_SECONDS_CAP, budget_reserved: budget.atomic, task_recorded: recorded });
}

// --- Browser request (POST /v1/agent/browser-request) ----------------------
// Files a task for the owner to run in a full browser: signed-in sessions,
// clicking, typing, forms, downloads -- everything direct reads cannot do.
// The owner (or the owner's Muse) completes it; the agent polls
// browser_task_status. State-changing requests are flagged
// needs_owner_approval and must not run until the owner says so.
async function browserRequest(request, env) {
  const auth = await authenticateAgent(request, env);
  if (auth.error) return auth.error;
  const agent = auth.agent;
  if (!browserCapable(agent, "browser_request")) return json({ error: "Agent does not have the browser_request capability" }, 403);
  const parsed = await readJson(request, MAX_AGENT_PAYLOAD_BYTES);
  if (parsed.error) return parsed.error;
  const p = parsed.value;
  const bad = (msg) => json({ error: msg }, 400);
  if (!p || typeof p !== "object" || Array.isArray(p)) return bad("Payload must be a JSON object");
  if (!isStr(p.goal, 2000) || !p.goal.trim()) return bad("goal is required");
  const url = p.url != null ? validBrowserUrl(p.url) : null;
  if (p.url != null && !url) return bad("url must be a public http(s) URL");
  const steps = Array.isArray(p.steps) ? p.steps.filter(s => typeof s === "string").slice(0, 25) : [];
  const needsApproval = browserNeedsApproval(p.goal, steps);
  const task = await insertBrowserTask(env, { agent_id: agent.id, kind: "request", url, goal: p.goal.trim(), steps, status: "pending", needs_owner_approval: needsApproval });
  if (!task) return json({ error: "Could not file the browser request" }, 502);
  return json({ task_id: task.id, status: "pending", needs_owner_approval: needsApproval, note: needsApproval ? "This request changes state (sign-in, submit, pay, post, publish or delete). The owner must approve it before it runs." : "The owner will run this in a full browser and post the result. Poll browser_task_status for the outcome." }, 201);
}

// --- Browser task status (POST /v1/agent/browser-task-status) --------------
// An agent may read only its own tasks.
async function browserTaskStatus(request, env) {
  const auth = await authenticateAgent(request, env);
  if (auth.error) return auth.error;
  const agent = auth.agent;
  const parsed = await readJson(request, MAX_AGENT_PAYLOAD_BYTES);
  if (parsed.error) return parsed.error;
  const p = parsed.value;
  if (!p || typeof p !== "object" || !isStr(p.task_id, 100) || !p.task_id.trim()) return json({ error: "task_id is required" }, 400);
  const res = await serviceRest(env, { table: "browser_tasks", query: "id=" + eq(p.task_id.trim()) + "&agent_id=" + eq(agent.id) + "&select=id,kind,url,goal,status,result_text,result_summary,error,r2_key,needs_owner_approval,created_at,completed_at" });
  if (!res.ok) return json({ error: "Could not read the browser task" }, 502);
  const task = Array.isArray(res.data) ? res.data[0] : null;
  if (!task) return json({ error: "Browser task not found" }, 404);
  return json({ task });
}

// --- Complete a requested browser task (POST /v1/browser-tasks/complete) ---
// Owner-only. Only kind='request' tasks can be completed this way; direct
// tasks are completed by the Worker itself.
async function completeBrowserTask(request, env, token) {
  const parsed = await readJson(request, MAX_AGENT_PAYLOAD_BYTES);
  if (parsed.error) return parsed.error;
  const p = parsed.value;
  const bad = (msg) => json({ error: msg }, 400);
  if (!p || typeof p !== "object" || Array.isArray(p)) return bad("Payload must be a JSON object");
  if (!isStr(p.task_id, 100) || !p.task_id.trim()) return bad("task_id is required");
  if (p.status !== "done" && p.status !== "failed") return bad("status must be done or failed");
  if (p.result_text != null && !isStr(p.result_text, 20000)) return bad("result_text is too long");
  if (p.result_summary != null && !isStr(p.result_summary, 2000)) return bad("result_summary is too long");
  if (p.error != null && !isStr(p.error, 2000)) return bad("error is too long");
  const found = await serviceRest(env, { table: "browser_tasks", query: "id=" + eq(p.task_id.trim()) + "&select=id,kind,status" });
  if (!found.ok) return json({ error: "Could not read the browser task" }, 502);
  const task = Array.isArray(found.data) ? found.data[0] : null;
  if (!task) return json({ error: "Browser task not found" }, 404);
  if (task.kind !== "request") return bad("Only requested browser tasks can be completed this way");
  if (["done", "failed", "cancelled"].includes(task.status)) return bad("Browser task is already " + task.status);
  const now = new Date().toISOString();
  // Conditional update: only a still-open task can be completed, so two
  // concurrent completions cannot both land (the loser gets 409).
  const upd = await serviceRest(env, { table: "browser_tasks", method: "PATCH",
    query: "id=" + eq(task.id) + "&status=in.(pending,running)",
    body: { status: p.status, result_text: p.result_text ?? null, result_summary: p.result_summary ?? null, error: p.error ?? null, completed_at: now, updated_at: now } });
  if (!upd.ok) return json({ error: "Could not complete the browser task" }, 502);
  if (Array.isArray(upd.data) && upd.data.length === 0) return json({ error: "Browser task is already completed" }, 409);
  return json({ task_id: task.id, status: p.status });
}

// --- Verifier (mirrors verifier.server.js) --------------------------------
function verdictFor(trust) {
  return trust >= 75 ? "certified" : trust >= 50 ? "provisional" : trust >= 25 ? "stale" : "rejected";
}

function trustFromDimensions(d) {
  return round2(0.30 * d.source_quality + 0.25 * d.corroboration + 0.20 * d.recency + 0.25 * d.claim_support);
}

// Deterministic fallback: scores the filing from source metadata only.
// It never claims a source was fetched or read — findings say so, and the
// recorded model name is "heuristic-fallback". Because no source is
// actually read, its trust score is capped below the certification
// threshold (75): metadata alone can reach "provisional", never
// "certified". Certification requires the AI verifier (or a human).
const HEURISTIC_TRUST_CAP = 74;
function heuristicVerification(entry, sources) {
  const supportValue = { supports: 100, unclear: 50, unchecked: 40, contradicts: 0, unreachable: 10 };
  const avg = (xs) => xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0;
  const findings = sources.map(s => {
    const kept = s.check_status && s.check_status !== "unchecked" ? s.check_status : null;
    return {
      source_id: s.id, title: s.title, url: s.url || null,
      check_status: kept || (s.url ? "unclear" : "unreachable"),
      note: "Heuristic fallback: the source was not independently fetched or read.",
    };
  });
  const dimensions = {
    source_quality: sources.length ? round2(avg(sources.map(s =>
      25 * (s.url ? 1 : 0) + 25 * (s.publisher ? 1 : 0) + 25 * (s.excerpt ? 1 : 0) + 25 * (s.published_date ? 1 : 0)))) : 0,
    corroboration: sources.length
      ? Math.min(100, new Set(sources.map(s => String(s.publisher || "").trim().toLowerCase()).filter(Boolean)).size * 40 + (sources.length > 1 ? 10 : 0))
      : 0,
    recency: sources.length ? round2(avg(sources.map(s => {
      if (!s.published_date) return 40;
      const ageDays = (Date.now() - Date.parse(s.published_date)) / 86400000;
      if (Number.isNaN(ageDays) || ageDays < 0) return 40; // undated/future-dated: unverifiable, not fresh
      return ageDays <= 365 ? 100 : ageDays <= 730 ? 80 : ageDays <= 1825 ? 60 : ageDays <= 3650 ? 40 : 20;
    }))) : 30,
    claim_support: sources.length ? round2(avg(findings.map(f => supportValue[f.check_status] ?? 40))) : 0,
  };
  const raw_trust_score = trustFromDimensions(dimensions);
  const trust_score = Math.min(raw_trust_score, HEURISTIC_TRUST_CAP);
  return { dimensions, source_findings: findings, trust_score, raw_trust_score,
    certification_capped: raw_trust_score > HEURISTIC_TRUST_CAP,
    verdict: verdictFor(trust_score), model: "heuristic-fallback" };
}

async function aiVerification(env, entry, sources) {
  const out = await aiJson(env, {
    model: DEFAULT_AI_MODEL, temperature: 0.1, maxTokens: 1200,
    messages: [
      { role: "system", content: "You are the SIGIL Validity Verifier. Assess the research claim against its sources. Reply with JSON only: {\"dimensions\":{\"source_quality\":0-100,\"corroboration\":0-100,\"recency\":0-100,\"claim_support\":0-100},\"source_findings\":[{\"source_id\":\"<id>\",\"check_status\":\"supports|contradicts|unclear|unreachable\",\"note\":\"<short>\"}]}" },
      { role: "user", content: JSON.stringify({ title: entry.title, topic: entry.topic, claim: entry.summary, body: entry.body, sources: sources.map(s => ({ id: s.id, title: s.title, url: s.url, publisher: s.publisher, published_date: s.published_date, excerpt: s.excerpt })) }) },
    ],
  });
  if (!out || typeof out !== "object" || !out.dimensions) return null;
  const dimensions = {};
  for (const k of ["source_quality", "corroboration", "recency", "claim_support"]) {
    if (!Number.isFinite(Number(out.dimensions[k]))) return null;
    dimensions[k] = round2(clampScore(Number(out.dimensions[k])));
  }
  const byId = new Map(sources.map(s => [s.id, s]));
  const findings = [];
  for (const f of Array.isArray(out.source_findings) ? out.source_findings : []) {
    const s = byId.get(f?.source_id);
    if (!s) continue;
    findings.push({ source_id: s.id, title: s.title, url: s.url || null, check_status: CHECK_STATUSES.has(f.check_status) && f.check_status !== "unchecked" ? f.check_status : "unclear", note: isStr(f.note, 500) ? f.note : "" });
  }
  for (const s of sources) if (!findings.some(f => f.source_id === s.id)) {
    findings.push({ source_id: s.id, title: s.title, url: s.url || null, check_status: "unclear", note: "Not assessed by the model." });
  }
  const trust_score = trustFromDimensions(dimensions);
  return { dimensions, source_findings: findings, trust_score, verdict: verdictFor(trust_score), model: DEFAULT_AI_MODEL };
}

async function verifyEntry(request, env, token) {
  const parsed = await readJson(request, 4096);
  if (parsed.error) return parsed.error;
  const entryId = parsed.value?.entry_id;
  if (typeof entryId !== "string" || !entryId) return json({ error: "entry_id is required" }, 400);
  const entryRes = await memberRest(env, token, { table: "research_entries", query: "id=" + eq(entryId) + "&select=*" });
  if (!entryRes.ok) return json({ error: "Could not load the research entry" }, 502);
  const entry = Array.isArray(entryRes.data) ? entryRes.data[0] : null;
  if (!entry) return json({ error: "Research entry not found" }, 404);
  const srcRes = await memberRest(env, token, { table: "research_sources", query: "entry_id=" + eq(entryId) + "&select=*" });
  if (!srcRes.ok) return json({ error: "Could not load the entry sources" }, 502);
  const sources = Array.isArray(srcRes.data) ? srcRes.data : [];
  const result = (await aiVerification(env, entry, sources)) || heuristicVerification(entry, sources);
  const verRes = await memberRest(env, token, { table: "verifications", method: "POST", body: {
    entry_id: entry.id, owner_id: entry.owner_id, agent_name: entry.agent_name,
    verifier: "SIGIL Validity Verifier", model: result.model,
    trust_score: result.trust_score, verdict: result.verdict,
    dimensions: result.dimensions, source_findings: result.source_findings,
  } });
  if (!verRes.ok || !Array.isArray(verRes.data) || !verRes.data[0]) return json({ error: "Could not record the verification" }, 502);
  const entryUpd = await memberRest(env, token, { table: "research_entries", method: "PATCH", query: "id=" + eq(entry.id), body: {
    trust_score: result.trust_score, dimensions: result.dimensions, status: result.verdict, updated_at: new Date().toISOString(),
  } });
  let sourcesUpdated = 0, sourcesFailed = 0;
  for (const f of result.source_findings) {
    const src = sources.find(s => s.id === f.source_id);
    if (src && src.check_status !== f.check_status) {
      const r = await memberRest(env, token, { table: "research_sources", method: "PATCH", query: "id=" + eq(src.id), body: { check_status: f.check_status } });
      if (r.ok) sourcesUpdated++; else sourcesFailed++;
    }
  }
  const partial = !entryUpd.ok || sourcesFailed > 0;
  return json({ verification: verRes.data[0], trust_score: result.trust_score, verdict: result.verdict, dimensions: result.dimensions, model: result.model,
    ...(result.certification_capped ? { certification_capped: true, raw_trust_score: result.raw_trust_score } : {}),
    entry_updated: entryUpd.ok, sources_updated: sourcesUpdated, sources_failed: sourcesFailed, partial });
}

// --- Judge (mirrors judge.server.js) ---------------------------------------
// Governance rule carried from the source: the judge may never change a
// criterion definition. When its assessment says a definition should
// change, it files a criteria_change_requests row and a board member
// decides; the criterion itself is left untouched.
function heuristicJudgment(submission, category, criteria) {
  const evidenceCount = Array.isArray(submission.evidence) ? submission.evidence.length : 0;
  const summaryLength = String(submission.summary || "").length;
  const fraction = Math.min(0.9, 0.35 + Math.min(evidenceCount, 4) * 0.08 + (summaryLength >= 300 ? 0.2 : summaryLength >= 100 ? 0.12 : summaryLength > 0 ? 0.05 : 0));
  return {
    model: "heuristic-fallback",
    understanding: "Heuristic fallback: scored from the nomination's evidence count and summary only; the board should review before approving.",
    assessment: "Nomination for " + submission.nominee_name + " in " + (category?.name || submission.category_name || "its category") + " with " + evidenceCount + " evidence item(s). Scored at a uniform evidence-based fraction pending board review.",
    criteria_scores: criteria.map(c => ({ criterion_id: c.id, criterion_name: c.name, score: round2(Number(c.max_points) * fraction), max_points: Number(c.max_points), rationale: "Heuristic fallback score." })),
    criteria_change_requests: [],
  };
}

async function aiJudgment(env, submission, category, criteria) {
  const out = await aiJson(env, {
    model: DEFAULT_AI_MODEL, temperature: 0.2, maxTokens: 1600,
    messages: [
      { role: "system", content: "You are the awards judge for a private board. Score the submission against every criterion (score between 0 and the criterion max_points). You may NOT change any criterion definition; if a definition is unfit, request a change instead. Reply with JSON only: {\"understanding\":\"...\",\"assessment\":\"...\",\"criteria_scores\":[{\"criterion_id\":\"<id>\",\"score\":<number>,\"rationale\":\"...\"}],\"criteria_change_requests\":[{\"criterion_name\":\"...\",\"proposed_definition\":\"...\",\"purpose\":\"...\",\"intent\":\"...\"}]}" },
      { role: "user", content: JSON.stringify({ category: category ? { name: category.name, brief: category.private_brief || category.public_summary || null } : null, criteria: criteria.map(c => ({ id: c.id, name: c.name, max_points: c.max_points, definition: c.definition, anchors: c.anchors })), submission: { nominee_name: submission.nominee_name, nominee_type: submission.nominee_type, summary: submission.summary, evidence: submission.evidence } }) },
    ],
  });
  if (!out || !Array.isArray(out.criteria_scores)) return null;
  const fallback = heuristicJudgment(submission, category, criteria);
  const scores = criteria.map(c => {
    const s = out.criteria_scores.find(x => x && x.criterion_id === c.id);
    if (!s || !Number.isFinite(Number(s.score))) return fallback.criteria_scores.find(x => x.criterion_id === c.id);
    return { criterion_id: c.id, criterion_name: c.name, score: round2(Math.min(Number(c.max_points), Math.max(0, Number(s.score)))), max_points: Number(c.max_points), rationale: isStr(s.rationale, 1000) ? s.rationale : "" };
  });
  const requests = [];
  for (const r of Array.isArray(out.criteria_change_requests) ? out.criteria_change_requests : []) {
    if (!r || !isStr(r.criterion_name, 200) || !isStr(r.proposed_definition, 4000) || !r.proposed_definition.trim()) continue;
    const crit = criteria.find(c => c.name.toLowerCase() === r.criterion_name.toLowerCase());
    requests.push({ criterion_name: crit ? crit.name : r.criterion_name, current_definition: crit ? crit.definition : null, proposed_definition: r.proposed_definition, purpose: isStr(r.purpose, 2000) ? r.purpose : null, intent: isStr(r.intent, 2000) ? r.intent : null });
  }
  return { model: DEFAULT_AI_MODEL, understanding: isStr(out.understanding, 4000) ? out.understanding : "", assessment: isStr(out.assessment, 8000) ? out.assessment : "", criteria_scores: scores, criteria_change_requests: requests };
}

async function judgeSubmission(request, env, token) {
  const parsed = await readJson(request, 4096);
  if (parsed.error) return parsed.error;
  const submissionId = parsed.value?.submission_id;
  if (typeof submissionId !== "string" || !submissionId) return json({ error: "submission_id is required" }, 400);
  const subRes = await memberRest(env, token, { table: "submissions", query: "id=" + eq(submissionId) + "&select=*" });
  if (!subRes.ok) return json({ error: "Could not load the submission" }, 502);
  const submission = Array.isArray(subRes.data) ? subRes.data[0] : null;
  if (!submission) return json({ error: "Submission not found" }, 404);
  const catRes = await memberRest(env, token, { table: "award_categories", query: "id=" + eq(submission.category_id) + "&select=*" });
  const category = catRes.ok && Array.isArray(catRes.data) ? catRes.data[0] : null;
  const critRes = await memberRest(env, token, { table: "judging_criteria", query: "category_id=" + eq(submission.category_id) + "&select=*" });
  if (!critRes.ok) return json({ error: "Could not load the judging criteria" }, 502);
  const criteria = (Array.isArray(critRes.data) ? critRes.data : []).slice().sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0));
  if (!criteria.length) return json({ error: "This category has no judging criteria yet" }, 400);
  const result = (await aiJudgment(env, submission, category, criteria)) || heuristicJudgment(submission, category, criteria);
  const total = round2(result.criteria_scores.reduce((a, s) => a + s.score, 0));
  const max = round2(result.criteria_scores.reduce((a, s) => a + s.max_points, 0));
  const percentage = max > 0 ? round2((total / max) * 100) : 0;
  const recommendation = percentage >= 80 ? "award" : percentage >= 55 ? "shortlist" : "decline";
  const jRes = await memberRest(env, token, { table: "judgments", method: "POST", body: {
    submission_id: submission.id, category_id: submission.category_id, model: result.model,
    understanding: result.understanding, assessment: result.assessment,
    criteria_scores: result.criteria_scores, total_points: total, max_points: max,
    percentage, recommendation, status: "draft", judged_at: new Date().toISOString(),
  } });
  if (!jRes.ok || !Array.isArray(jRes.data) || !jRes.data[0]) return json({ error: "Could not record the judgment" }, 502);
  const judgment = jRes.data[0];
  let filed = 0;
  for (const r of result.criteria_change_requests) {
    const rRes = await memberRest(env, token, { table: "criteria_change_requests", method: "POST", body: {
      judgment_id: judgment.id, submission_id: submission.id, category_id: submission.category_id, ...r, status: "pending_review",
    } });
    if (rRes.ok) filed++;
  }
  const requested = result.criteria_change_requests.length;
  return json({ judgment, criteria_change_requests: filed, criteria_change_requests_requested: requested, partial: filed < requested });
}

// --- Agent chat (mirrors category-agent.server.js + Version A chat config) -
async function agentChat(request, env, token) {
  const parsed = await readJson(request, 65536);
  if (parsed.error) return parsed.error;
  const agentId = parsed.value?.agent_id;
  const messages = parsed.value?.messages;
  if (typeof agentId !== "string" || !agentId) return json({ error: "agent_id is required" }, 400);
  if (!Array.isArray(messages) || !messages.length || messages.length > 50) return json({ error: "messages must be a non-empty array" }, 400);
  for (const m of messages) {
    if (!m || !["user", "assistant"].includes(m.role) || !isStr(m.content, 4000) || !m.content.trim()) {
      return json({ error: "each message needs a user/assistant role and content" }, 400);
    }
  }
  const aRes = await memberRest(env, token, { table: "agents", query: "id=" + eq(agentId) + "&select=id,name,system_prompt,model,temperature,max_tokens,max_messages,is_active" });
  if (!aRes.ok) return json({ error: "Could not load the agent" }, 502);
  const agent = Array.isArray(aRes.data) ? aRes.data[0] : null;
  if (!agent) return json({ error: "Agent not found" }, 404);
  if (!agent.system_prompt) return json({ error: "This agent has no chat configuration" }, 400);
  if (agent.is_active === false) return json({ error: "This agent's chat is disabled" }, 403);
  if (!env.AI || typeof env.AI.run !== "function") return json({ error: "AI is not configured on this Worker" }, 503);
  const maxMessages = Math.min(100, Math.max(2, Number(agent.max_messages) || 20));
  const history = messages.slice(-(maxMessages - 1)).map(m => ({ role: m.role, content: m.content }));
  const model = workersAiModel(agent.model);
  const memory = await memoryRecallContext(env, token);
  // Identity re-anchor after the (shared, potentially long) memory block:
  // specialist prompts seeded DB-direct described the agent in the third
  // person, and the memory deck diluted identity enough that agents
  // answered as a generic "AI assistant" (verified live 2026-12-13).
  // The registry name is the display identity; restate it last so it is
  // the freshest system instruction before the conversation.
  const facts = "Canonical Interplanetary Fund (IFund) facts — always use these over any older prompt or memory text: " +
    "founder Michelle Rogers (Mikki), Everett, Washington; Washington sole proprietorship (not an S-corp); " +
    "tiers Free $0 (7% fee), Premium $4.99/mo (3%), Unlimited $9.99/mo (1%); new users get a 14-day free trial with card saved; " +
    "brand spelling is IFund; donations are live at interplanetaryfund.com.";
  const identity = "You are " + agent.name + ". Answer as " + agent.name +
    "; when asked who you are, introduce yourself by that name and role, " +
    "never as a generic AI assistant.";
  let result;
  try {
    result = await withTimeout(env.AI.run(model, { messages: [{ role: "system", content: agent.system_prompt }, ...(memory ? [{ role: "system", content: memory }] : []), { role: "system", content: facts }, { role: "system", content: identity }, ...history], temperature: Math.min(2, Math.max(0, Number.isFinite(Number(agent.temperature)) ? Number(agent.temperature) : 0.7)), max_tokens: Math.min(4096, Math.max(1, Math.trunc(Number(agent.max_tokens)) || 4096)) }), 45000, "Workers AI");
  } catch { return json({ error: "The AI service could not be reached" }, 502); }
  const reply = typeof result === "string" ? result : result?.response;
  if (typeof reply !== "string" || !reply.trim()) return json({ error: "The AI service returned no reply" }, 502);
  return json({ reply, model, agent: agent.name });
}

// --- MCP endpoint (POST /mcp) ------------------------------------------------
// Streamable HTTP transport (MCP 2025-03-26) with plain JSON responses; no
// SSE stream is offered (GET returns 405). The same two auth modes as the
// REST routes apply: a registered agent key (Bearer) unlocks the filing
// tools, an owner/admin Supabase JWT unlocks chat, verification, judging
// and reads. initialize and ping need no auth; tools/list and tools/call do.
// Tool calls reuse the existing handlers by building a synthetic Request
// with the tool arguments as its JSON body, so MCP and REST can never drift.
const MCP_PROTOCOL_VERSION = "2025-03-26";
const MCP_SERVER_INFO = { name: "executive-agent-research", version: "1.0.0" };

const MCP_TOOLS = [
  { name: "file_knowledge", auth: "agent", capability: "knowledge_entry", description: "File one researched finding into the executive knowledge base (POST /v1/agent/knowledge). Requires the knowledge_entry capability. Claim source-checked only for a source actually opened and read; otherwise the finding is filed unverified.", inputSchema: { type: "object", properties: { department: { type: "string", description: "Office area, e.g. leadership, finance, technology, relationships, IFund" }, topic: { type: "string" }, title: { type: "string" }, summary: { type: "string" }, source_url: { type: "string" }, source_name: { type: "string" }, verification: { type: "string", enum: ["unverified", "source-checked"] }, idempotency_key: { type: "string", description: "Optional retry key: re-filing with the same key resumes/replays instead of duplicating" } }, required: ["department", "topic", "title", "summary"] } },
  { name: "submit_research", auth: "agent", capability: "research_submission", description: "Submit a research entry with sources for verification (POST /v1/agent/research). Requires the research_submission capability; the owner is derived server-side.", inputSchema: { type: "object", properties: { title: { type: "string" }, topic: { type: "string" }, summary: { type: "string" }, body: { type: "string" }, domain: { type: "string", enum: ["technology", "industry", "policy", "other"] }, idempotency_key: { type: "string", description: "Optional retry key: re-filing with the same key resumes/replays instead of duplicating. Owner is derived server-side" }, sources: { type: "array", items: { type: "object", properties: { title: { type: "string" }, url: { type: "string" }, publisher: { type: "string" }, published_date: { type: "string" }, source_type: { type: "string" }, excerpt: { type: "string" }, credibility_note: { type: "string" } }, required: ["title"] } } }, required: ["title"] } },
  { name: "agent_chat", auth: "owner", description: "Chat with a registered executive agent using its registry chat configuration (POST /v1/chat).", inputSchema: { type: "object", properties: { agent_id: { type: "string" }, messages: { type: "array", items: { type: "object", properties: { role: { type: "string", enum: ["user", "assistant"] }, content: { type: "string" } }, required: ["role", "content"] } } }, required: ["agent_id", "messages"] } },
  { name: "verify_entry", auth: "owner", description: "Verify a research entry and record the verdict (POST /v1/verify).", inputSchema: { type: "object", properties: { entry_id: { type: "string" } }, required: ["entry_id"] } },
  { name: "judge_submission", auth: "owner", description: "Judge a submission against its category criteria (POST /v1/judge). Never changes a criterion definition.", inputSchema: { type: "object", properties: { submission_id: { type: "string" } }, required: ["submission_id"] } },
  { name: "list_knowledge", auth: "owner", description: "List knowledge entries, newest first.", inputSchema: { type: "object", properties: { department: { type: "string" }, topic: { type: "string" }, limit: { type: "integer", minimum: 1, maximum: 100 } } } },
  { name: "list_documents", auth: "owner", description: "List the owner's stored R2 documents.", inputSchema: { type: "object", properties: { prefix: { type: "string" } } } },
  { name: "browser_read", auth: "agent", capability: "browser_direct", description: "Open a public page in a real browser and read it as Markdown (direct Browser Run read). Public pages only: no sign-in, no cookies, no interaction. Counts against the shared 8-minute daily direct-browser budget.", inputSchema: { type: "object", properties: { url: { type: "string" }, goal: { type: "string" } }, required: ["url"] } },
  { name: "browser_screenshot", auth: "agent", capability: "browser_direct", description: "Capture a screenshot of a public page in a real browser and store it in R2 (direct Browser Run). Public pages only. Returns the R2 key. Counts against the shared 8-minute daily direct-browser budget.", inputSchema: { type: "object", properties: { url: { type: "string" }, goal: { type: "string" } }, required: ["url"] } },
  { name: "request_browser", auth: "agent", capability: "browser_request", description: "Ask the owner to run a browser task in a full browser: signed-in sessions, clicking, typing, forms, downloads. State-changing work (sign in, submit, pay, post, publish, delete) is flagged for owner approval first. Poll browser_task_status for the result.", inputSchema: { type: "object", properties: { url: { type: "string" }, goal: { type: "string" }, steps: { type: "array", items: { type: "string" } } }, required: ["goal"] } },
  { name: "browser_task_status", auth: "agent", description: "Check the status and result of one of your browser tasks (direct or requested).", inputSchema: { type: "object", properties: { task_id: { type: "string" } }, required: ["task_id"] } },
  { name: "complete_browser_task", auth: "owner", description: "Complete a requested browser task with its result (POST /v1/browser-tasks/complete). Only requested tasks can be completed this way.", inputSchema: { type: "object", properties: { task_id: { type: "string" }, status: { type: "string", enum: ["done", "failed"] }, result_text: { type: "string" }, result_summary: { type: "string" }, error: { type: "string" } }, required: ["task_id", "status"] } },
  { name: "add_memory_entry", auth: "agent", capability: "memory", description: "Store one entry in the shared agent memory deck (POST /v1/agent/memory): a fact, number, decision, person, quote or idea the owner or an agent should be able to recall later. Requires the memory capability. Entries can be added but never edited or deleted by an agent; the owner manages them in the deck.", inputSchema: { type: "object", properties: { kind: { type: "string", enum: ["fact", "number", "decision", "person", "quote", "idea"] }, title: { type: "string" }, detail: { type: "string" }, source: { type: "string" }, idempotency_key: { type: "string", description: "Optional retry key: re-adding with the same key replays instead of duplicating" } }, required: ["kind", "title"] } },
  { name: "list_memory_entries", auth: "agent", capability: "memory", description: "List shared agent memory deck entries, newest first (POST /v1/agent/memory/list). Optional kind filter and limit (1-100, default 50). Requires the memory capability.", inputSchema: { type: "object", properties: { kind: { type: "string", enum: ["fact", "number", "decision", "person", "quote", "idea"] }, limit: { type: "integer", minimum: 1, maximum: 100 } } } },
  { name: "search_memory_entries", auth: "agent", capability: "memory", description: "Search shared agent memory deck entries by substring across title, detail and source, newest first (POST /v1/agent/memory/search). Optional kind filter and limit (1-100, default 50). Requires the memory capability.", inputSchema: { type: "object", properties: { query: { type: "string" }, kind: { type: "string", enum: ["fact", "number", "decision", "person", "quote", "idea"] }, limit: { type: "integer", minimum: 1, maximum: 100 } }, required: ["query"] } },
  { name: "record_application_submission", auth: "agent", capability: "application_submissions", description: "Record or update (upsert by slug) one grant/program application in executive.application_submissions (POST /v1/agent/application-submissions): program, funder, award_amount, deadline_at/deadline_note, fee_amount/fee_status, status (prepared/partial/waiver_requested/submitted/unknown/skipped/ineligible/awarded/declined/closed), submitted_on/submitted_at, confirmation, full packet_content, packet_source, video_url, link_url, outcome, next_action, source. Requires the application_submissions capability. Records only facts on record — never invent a confirmation or date; this never submits or pays anything externally.", inputSchema: { type: "object", properties: { slug: { type: "string" }, program: { type: "string" }, funder: { type: "string" }, program_url: { type: "string" }, award_amount: { type: "number" }, currency: { type: "string" }, deadline_at: { type: "string" }, deadline_note: { type: "string" }, fee_amount: { type: "number" }, fee_status: { type: "string", enum: ["free", "waived", "fee_required_unpaid", "fee_paid", "unknown"] }, status: { type: "string", enum: ["prepared", "partial", "waiver_requested", "submitted", "unknown", "skipped", "ineligible", "awarded", "declined", "closed"] }, submitted_on: { type: "string" }, submitted_at: { type: "string" }, confirmation: { type: "string" }, packet_content: { type: "string" }, packet_source: { type: "string" }, video_url: { type: "string" }, link_url: { type: "string" }, outcome: { type: "string" }, next_action: { type: "string" }, source: { type: "string" } }, required: ["slug", "program"] } },
  { name: "list_application_submissions", auth: "agent", capability: "application_submissions", description: "List recorded grant/program applications, earliest deadline first (POST /v1/agent/application-submissions/list). Optional status filter, limit (1-100, default 50), include_packet to also return packet_content. Requires the application_submissions capability.", inputSchema: { type: "object", properties: { status: { type: "string", enum: ["prepared", "partial", "waiver_requested", "submitted", "unknown", "skipped", "ineligible", "awarded", "declined", "closed"] }, limit: { type: "integer", minimum: 1, maximum: 100 }, include_packet: { type: "boolean" } } } },
  { name: "search_application_submissions", auth: "agent", capability: "application_submissions", description: "Search recorded applications by substring across slug, program, funder, confirmation, packet_content, outcome, next_action and source (POST /v1/agent/application-submissions/search). Optional status/limit/include_packet. Requires the application_submissions capability.", inputSchema: { type: "object", properties: { query: { type: "string" }, status: { type: "string", enum: ["prepared", "partial", "waiver_requested", "submitted", "unknown", "skipped", "ineligible", "awarded", "declined", "closed"] }, limit: { type: "integer", minimum: 1, maximum: 100 }, include_packet: { type: "boolean" } }, required: ["query"] } },
  { name: "get_application_submission", auth: "agent", capability: "application_submissions", description: "Read one recorded grant/program application by slug, including full packet content (POST /v1/agent/application-submissions/get). Requires the application_submissions capability.", inputSchema: { type: "object", properties: { slug: { type: "string" } }, required: ["slug"] } },
];

const mcpJson = (body, status = 200) => json(body, status);
const mcpError = (id, code, message) => mcpJson({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });

async function mcpAuth(request, env) {
  const agentAuth = await authenticateAgent(request, env);
  if (!agentAuth.error) return { kind: "agent", agent: agentAuth.agent };
  if (agentAuth.error.status === 403) return { error: agentAuth.error };
  const ownerAuth = await authenticate(request, env);
  if (!ownerAuth.error) return { kind: "owner", id: ownerAuth.id, token: ownerAuth.token };
  if (ownerAuth.error.status === 403) return { error: ownerAuth.error };
  return { error: json({ error: "Authentication required" }, 401) };
}

function mcpInnerRequest(request, args) {
  return new Request("https://mcp.internal/v1", { method: "POST", headers: { "content-type": "application/json", authorization: request.headers.get("authorization") || "" }, body: JSON.stringify(args ?? {}) });
}

async function mcpCallResult(response) {
  const status = response.status;
  let data = null;
  try { data = await response.json(); } catch { data = null; }
  if (status >= 400) {
    const msg = (data && data.error) || ("Request failed with status " + status);
    return { content: [{ type: "text", text: msg }], isError: true };
  }
  return { content: [{ type: "text", text: JSON.stringify(data) }] };
}

async function mcpListKnowledge(env, token, args) {
  const limit = Math.min(100, Math.max(1, Number(args?.limit) || 20));
  let query = "select=id,department,topic,title,verification,created_at&order=created_at.desc&limit=" + limit;
  if (typeof args?.department === "string" && args.department) query += "&department=eq." + encodeURIComponent(args.department);
  if (typeof args?.topic === "string" && args.topic) query += "&topic=eq." + encodeURIComponent(args.topic);
  const res = await memberRest(env, token, { table: "knowledge", query });
  if (!res.ok) return json({ error: "Could not list knowledge entries" }, 502);
  return json({ entries: Array.isArray(res.data) ? res.data : [] });
}

async function mcpListDocuments(env, userId, args) {
  if (!env.RESEARCH_BUCKET) return json({ error: "Storage unavailable" }, 503);
  const prefix = typeof args?.prefix === "string" ? args.prefix : "";
  if (prefix && !validKey(prefix)) return json({ error: "Invalid prefix" }, 400);
  const result = await env.RESEARCH_BUCKET.list({ prefix: "documents/" + userId + "/" + prefix, limit: 100 });
  return json({ objects: result.objects.map(x => ({ name: x.key.slice(("documents/" + userId + "/").length), size: x.size, uploaded: x.uploaded })), truncated: result.truncated });
}

async function handleMcp(request, env) {
  if (request.method !== "POST") return methodNotAllowed("POST");
  const parsedBody = await readJson(request, 320 * 1024);
  if (parsedBody.error) return parsedBody.error.status === 413 ? parsedBody.error : mcpError(null, -32700, "Parse error");
  const body = parsedBody.value;
  if (Array.isArray(body)) return mcpError(null, -32600, "Invalid Request");
  if (body && typeof body === "object" && typeof body.method === "string" && body.method.startsWith("notifications/") && body.id === undefined) {
    return new Response(null, { status: 202 });
  }
  if (!body || typeof body !== "object" || body.jsonrpc !== "2.0" || typeof body.method !== "string") {
    return mcpError(body?.id ?? null, -32600, "Invalid Request");
  }
  if (body.id !== undefined && body.id !== null && typeof body.id !== "string" && typeof body.id !== "number") return mcpError(null, -32600, "Invalid Request");
  const id = body.id ?? null;
  if (body.method === "initialize") {
    const requested = body.params?.protocolVersion;
    const protocolVersion = ["2025-03-26", "2024-11-05"].includes(requested) ? requested : MCP_PROTOCOL_VERSION;
    return mcpJson({ jsonrpc: "2.0", id, result: { protocolVersion, capabilities: { tools: { listChanged: false } }, serverInfo: MCP_SERVER_INFO, instructions: "Executive Agent MCP server. Agent-key auth files research and knowledge; owner JWT auth chats with agents, verifies entries, judges submissions, and reads knowledge and documents. Browser tools: agent keys read public pages directly (browser_read, browser_screenshot) within a shared daily budget, request full-browser work (request_browser) and poll it (browser_task_status); the owner completes requests (complete_browser_task). Knowledge disciplines: the agent researches and files under five skills defined in executiveagent/skills/<name>/SKILL.md — business-law, economics, investing, psychology, and social-engineering (ethical stakeholder engagement only) — filed only through file_knowledge and submit_research, never by inventing a tool. Memory deck: a memory-capable agent stores and recalls shared entries (fact, number, decision, person, quote, idea) with add_memory_entry, list_memory_entries and search_memory_entries; entries are add-only for agents — the owner edits and deletes them in the deck. Application submissions: a capability-gated agent records every grant/program application (program, deadline, fee, status, submitted date, confirmation, full packet content, video/link, outcome, source) with record_application_submission (upsert by slug) and recalls them with list_application_submissions / search_application_submissions; recording never submits or pays externally and unknown confirmations/dates stay null." } });
  }
  if (body.method === "ping") return mcpJson({ jsonrpc: "2.0", id, result: {} });
  if (body.method === "tools/list" || body.method === "tools/call") {
    const auth = await mcpAuth(request, env);
    if (auth.error) return auth.error;
    if (body.method === "tools/list") {
      const tools = MCP_TOOLS.filter(t => t.auth === auth.kind && (auth.kind !== "agent" || !t.capability || agentCapable(auth.agent, t.capability))).map(({ auth: _auth, capability: _capability, ...rest }) => rest);
      return mcpJson({ jsonrpc: "2.0", id, result: { tools } });
    }
    const params = body.params ?? {};
    if (typeof params.name !== "string" || !params.name) return mcpError(id, -32602, "Tool name is required");
    const tool = MCP_TOOLS.find(t => t.name === params.name);
    if (!tool) return mcpError(id, -32602, "Unknown tool: " + params.name);
    if (tool.auth !== auth.kind) return mcpError(id, -32602, "Tool " + params.name + " requires " + tool.auth + " authentication");
    const args = params.arguments ?? {};
    if (typeof args !== "object" || Array.isArray(args)) return mcpError(id, -32602, "Tool arguments must be an object");
    let response;
    if (params.name === "file_knowledge") response = await agentKnowledge(mcpInnerRequest(request, args), env);
    else if (params.name === "submit_research") response = await agentResearch(mcpInnerRequest(request, args), env);
    else if (params.name === "agent_chat") response = await agentChat(mcpInnerRequest(request, args), env, auth.token);
    else if (params.name === "verify_entry") response = await verifyEntry(mcpInnerRequest(request, args), env, auth.token);
    else if (params.name === "judge_submission") response = await judgeSubmission(mcpInnerRequest(request, args), env, auth.token);
    else if (params.name === "list_knowledge") response = await mcpListKnowledge(env, auth.token, args);
    else if (params.name === "list_documents") response = await mcpListDocuments(env, auth.id, args);
    else if (params.name === "browser_read") response = await browserRead(mcpInnerRequest(request, args), env);
    else if (params.name === "browser_screenshot") response = await browserScreenshot(mcpInnerRequest(request, args), env);
    else if (params.name === "request_browser") response = await browserRequest(mcpInnerRequest(request, args), env);
    else if (params.name === "browser_task_status") response = await browserTaskStatus(mcpInnerRequest(request, args), env);
    else if (params.name === "complete_browser_task") response = await completeBrowserTask(mcpInnerRequest(request, args), env, auth.token);
    else if (params.name === "add_memory_entry") response = await agentMemoryAdd(mcpInnerRequest(request, args), env);
    else if (params.name === "list_memory_entries") response = await agentMemoryList(mcpInnerRequest(request, args), env);
    else if (params.name === "search_memory_entries") response = await agentMemorySearch(mcpInnerRequest(request, args), env);
    else if (params.name === "record_application_submission") response = await agentSubmissionRecord(mcpInnerRequest(request, args), env);
    else if (params.name === "list_application_submissions") response = await agentSubmissionList(mcpInnerRequest(request, args), env);
    else if (params.name === "search_application_submissions") response = await agentSubmissionSearch(mcpInnerRequest(request, args), env);
    else if (params.name === "get_application_submission") response = await agentSubmissionGet(mcpInnerRequest(request, args), env);
    const result = await mcpCallResult(response);
    return mcpJson({ jsonrpc: "2.0", id, result });
  }
  return mcpError(id, -32601, "Method not found: " + body.method);
}

async function handle(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/health") {
      if (!["GET","HEAD"].includes(request.method)) return methodNotAllowed("GET, HEAD");
      const health = json({service:"executive-agent-research",status:env.RESEARCH_BUCKET?"ok":"storage-unavailable",release:RELEASE,build:typeof env.BUILD_SHA==="string"&&env.BUILD_SHA?env.BUILD_SHA:"unknown",configured:{storage:!!env.RESEARCH_BUCKET,ai:!!(env.AI&&typeof env.AI.run==="function"),browser:!!(env.BROWSER&&typeof env.BROWSER.quickAction==="function"),supabase:!!(env.SUPABASE_URL&&env.SUPABASE_PUBLISHABLE_KEY),agent_access:!!env[SERVICE_KEY_ENV],github_token:!!env.GITHUB_TOKEN},time:new Date().toISOString()});
      return request.method === "HEAD" ? new Response(null,{status:health.status,headers:health.headers}) : health;
    }
    if (url.pathname === "/v1/agent/research") {
      if (request.method !== "POST") return methodNotAllowed("POST");
      return agentResearch(request, env);
    }
    if (url.pathname === "/v1/agent/knowledge") {
      if (request.method !== "POST") return methodNotAllowed("POST");
      return agentKnowledge(request, env);
    }
    if (url.pathname === "/v1/agent/browser-read") {
      if (request.method !== "POST") return methodNotAllowed("POST");
      return browserRead(request, env);
    }
    if (url.pathname === "/v1/agent/browser-screenshot") {
      if (request.method !== "POST") return methodNotAllowed("POST");
      return browserScreenshot(request, env);
    }
    if (url.pathname === "/v1/agent/browser-request") {
      if (request.method !== "POST") return methodNotAllowed("POST");
      return browserRequest(request, env);
    }
    if (url.pathname === "/v1/agent/browser-task-status") {
      if (request.method !== "POST") return methodNotAllowed("POST");
      return browserTaskStatus(request, env);
    }
    if (url.pathname === "/v1/agent/memory") {
      if (request.method !== "POST") return methodNotAllowed("POST");
      return agentMemoryAdd(request, env);
    }
    if (url.pathname === "/v1/agent/memory/list") {
      if (request.method !== "POST") return methodNotAllowed("POST");
      return agentMemoryList(request, env);
    }
    if (url.pathname === "/v1/agent/memory/search") {
      if (request.method !== "POST") return methodNotAllowed("POST");
      return agentMemorySearch(request, env);
    }
    if (url.pathname === "/v1/agent/application-submissions") {
      if (request.method !== "POST") return methodNotAllowed("POST");
      return agentSubmissionRecord(request, env);
    }
    if (url.pathname === "/v1/agent/application-submissions/list") {
      if (request.method !== "POST") return methodNotAllowed("POST");
      return agentSubmissionList(request, env);
    }
    if (url.pathname === "/v1/agent/application-submissions/search") {
      if (request.method !== "POST") return methodNotAllowed("POST");
      return agentSubmissionSearch(request, env);
    }
    if (url.pathname === "/v1/agent/application-submissions/get") {
      if (request.method !== "POST") return methodNotAllowed("POST");
      return agentSubmissionGet(request, env);
    }
    if (url.pathname === "/v1/browser-tasks/complete") {
      if (request.method !== "POST") return methodNotAllowed("POST");
      const user = await authenticate(request, env);
      if (user.error) return user.error;
      return completeBrowserTask(request, env, user.token);
    }
    if (url.pathname === "/mcp") {
      return handleMcp(request, env);
    }

    if (["/v1/verify", "/v1/judge", "/v1/chat"].includes(url.pathname)) {
      if (request.method !== "POST") return methodNotAllowed("POST");
      const user = await authenticate(request, env);
      if (user.error) return user.error;
      if (url.pathname === "/v1/verify") return verifyEntry(request, env, user.token);
      if (url.pathname === "/v1/judge") return judgeSubmission(request, env, user.token);
      return agentChat(request, env, user.token);
    }
    if (!url.pathname.startsWith("/v1/documents") || !["GET","PUT","DELETE"].includes(request.method)) {
      return json({error:"Not found"},404);
    }
    if (!env.RESEARCH_BUCKET) return json({error:"Storage unavailable"},503);
    const user = await authenticate(request, env);
    if (user.error) return user.error;
    if (url.pathname === "/v1/documents") {
      if (request.method !== "GET") return methodNotAllowed("GET");
      const prefix = url.searchParams.get("prefix") || "";
      if (prefix && !validKey(prefix)) return json({error:"Invalid prefix"},400);
      const cursor = url.searchParams.get("cursor") || undefined;
      const result = await env.RESEARCH_BUCKET.list({prefix:"documents/" + user.id + "/" + prefix,limit:100,cursor});
      return json({objects:result.objects.map(x=>({name:x.key.slice(("documents/" + user.id + "/").length),size:x.size,uploaded:x.uploaded})),truncated:result.truncated,next_cursor:result.truncated?result.cursor??null:null});
    }
    if (!url.pathname.startsWith("/v1/documents/")) return json({error:"Not found"},404);
    let key;
    try { key = decodeURIComponent(url.pathname.slice("/v1/documents/".length)); }
    catch { return json({error:"Invalid document name"},400); }
    if (!validKey(key)) return json({error:"Invalid document name"},400);
    const objectKey = "documents/" + user.id + "/" + key;
    if (request.method === "PUT") {
      const type = (request.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
      if (!allowedTypes.has(type)) return json({error:"Unsupported content type"},415);
      const max = 10 * 1024 * 1024;
      const declared = request.headers.get("content-length");
      if (declared && (!/^\d+$/.test(declared) || Number(declared)>max)) return json({error:"Document too large"},413);
      // Stream with a hard cap: a chunked body without content-length
      // must not buffer unboundedly before the 413.
      const chunks = []; let total = 0;
      if (request.body && typeof request.body.getReader === "function") {
        const reader = request.body.getReader();
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          total += value.byteLength;
          if (total > max) { try { await reader.cancel(); } catch { /* already closed */ } return json({error:"Document too large"},413); }
          chunks.push(value);
        }
      } else {
        const buf = new Uint8Array(await request.arrayBuffer());
        total = buf.byteLength;
        if (total > max) return json({error:"Document too large"},413);
        chunks.push(buf);
      }
      const data = new Uint8Array(total);
      let offset = 0;
      for (const chunk of chunks) { data.set(chunk, offset); offset += chunk.byteLength; }
      await env.RESEARCH_BUCKET.put(objectKey,data,{httpMetadata:{contentType:type},customMetadata:{owner:user.id}});
      return json({stored:true,name:key,size:data.byteLength},201);
    }
    if (request.method === "DELETE") {
      const existing = typeof env.RESEARCH_BUCKET.head === "function"
        ? await env.RESEARCH_BUCKET.head(objectKey)
        : await env.RESEARCH_BUCKET.get(objectKey);
      const existed = !!existing;
      if (existed) await env.RESEARCH_BUCKET.delete(objectKey);
      return json({deleted:existed,existed,name:key});
    }
    const object = await env.RESEARCH_BUCKET.get(objectKey);
    if (!object) return json({error:"Not found"},404);
    const headers = new Headers({"content-type":object.httpMetadata?.contentType || "application/octet-stream","cache-control":"private, no-store","x-content-type-options":"nosniff","content-disposition":"attachment"});
    return new Response(object.body,{headers});
}

// Only the executive console origin is permitted browser CORS access.
const CONSOLE_ORIGIN = "https://interplanetarysister.github.io";
function withCors(response, origin) {
  if (origin !== CONSOLE_ORIGIN) return response;
  const h = new Headers(response.headers);
  h.set("access-control-allow-origin", CONSOLE_ORIGIN);
  h.set("vary", "Origin");
  h.set("access-control-expose-headers", "content-disposition");
  return new Response(response.body, {status:response.status,statusText:response.statusText,headers:h});
}
export default {
  async fetch(request, env) {
    const origin = request.headers.get("origin");
    if (request.method === "OPTIONS") {
      if (origin !== CONSOLE_ORIGIN) return json({error:"Origin not allowed"},403);
      return new Response(null,{status:204,headers:{
        "access-control-allow-origin":CONSOLE_ORIGIN,
        "access-control-allow-methods":"GET, POST, PUT, DELETE, OPTIONS",
        "access-control-allow-headers":"authorization, content-type",
        "access-control-max-age":"600",
        "vary":"Origin"
      }});
    }
    const pathname = new URL(request.url).pathname;
    if (pathname !== "/health") {
      const retryAfter = rateLimited(request, pathname);
      if (retryAfter) return withCors(json({error:"Too many requests"},429,{"retry-after":String(retryAfter)}),origin);
    }
    const started = Date.now();
    try {
      const response = await handle(request,env);
      if (response.status >= 500) console.error(JSON.stringify({event:"worker_5xx",release:RELEASE,method:request.method,path:pathname,status:response.status,ms:Date.now()-started}));
      return withCors(response,origin);
    } catch (error) {
      console.error(JSON.stringify({event:"worker_unhandled",release:RELEASE,method:request.method,path:pathname,error:error?.name||"unknown",ms:Date.now()-started}));
      return withCors(json({error:"Internal error"},502),origin);
    }
  }
};
