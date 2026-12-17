# Cloudflare — Deploy-Source Pinning

## Canonical source

The canonical Worker source is:

- `cloudflare/executive-agent-research.mjs`

A second copy exists at:

- `executiveagent/src/research-worker.mjs`

**Both copies are preserved by owner directive.** Do not delete either one.

## What a deploy actually ships

The wrangler config for this Worker is
`executiveagent/wrangler.jsonc` (the deadline monitor has its own,
`cloudflare/wrangler.deadline-monitor.jsonc` — see below), and it sets:

```jsonc
"main": "src/research-worker.mjs"
```

So a wrangler deploy run from `executiveagent/` ships the **nested copy**
(`executiveagent/src/research-worker.mjs`), not the canonical copy in this
directory. Keep that in mind before deploying: editing only the canonical
copy changes nothing in a deploy until the nested copy is synced (see the
sync rule below).

## Account pinning

The `account_id` in `executiveagent/wrangler.jsonc` is the executive
Cloudflare account:

- Executive account: `ab53799fa1a2189dd6aee605504c9fa4`

**Never deploy executive assets to the Interplanetary Fund (IFund)
account:**

- iFund account: `c95db4f2c901f32776471b85f1eda15d`

## Sync rule

1. Edit the canonical copy: `cloudflare/executive-agent-research.mjs`.
2. Copy it byte-for-byte over the nested copy:
   `executiveagent/src/research-worker.mjs`.
3. Verify both copies match before any deploy:

   ```sh
   md5sum cloudflare/executive-agent-research.mjs executiveagent/src/research-worker.mjs
   ```

   The two hashes must be identical.

## Authorization

No deployment without the owner's explicit authorization.

## Phase 2 routes (live)

The Worker serves the Veritas Nexus feature routes, live since the
Phase 2 deployment (the earlier "source-only until deployed" heading
was stale: the routes are deployed and the Dec 1 browser-skill routes
were verified live 2026-12-01 with a `browser_read` /
`browser_screenshot` / `request_browser` round trip — see
`supabase/MIGRATIONS.md` steps 19–20):

| Method + path | Auth | Purpose |
|---|---|---|
| `POST /v1/agent/research` | Agent bearer key + `research_submission` capability | Agent research submission: files a pending `research_entries` row (owner derived server-side from the active owner membership; client `owner_id` ignored) plus its `research_sources`, bumps the agent's `submission_count` atomically. Optional `idempotency_key` resumes/replays on retry; without one a sources failure rolls the entry back |
| `POST /v1/agent/knowledge` | Agent bearer key + `knowledge_entry` capability | Autonomous knowledge entry: the agent files a researched finding herself — `executive.sources` (deduplicated by URL) + `executive.knowledge` + `public.executive_research` (deduplicated by `source_url`) + an audit row. Recorded as verified ONLY when the payload claims `source-checked` AND carries a `source_url`; otherwise filed unverified. Standing brief: `executiveagent/docs/AGENT_KNOWLEDGE_ENTRY.md` |
| `POST /v1/verify` | Member JWT (owner/admin, same gate as documents) | Verifier: scores an entry's sources (source_quality, corroboration, recency, claim_support), writes a `verifications` row, updates the entry's trust score/status and per-source `check_status`. Runs under the member's own JWT, so RLS applies |
| `POST /v1/judge` | Member JWT (owner/admin) | Judge: scores a submission against its category's criteria into a draft `judgments` row. A proposed criterion change files a `criteria_change_requests` row — the judge never edits a criterion |
| `POST /v1/chat` | Member JWT (owner/admin) | Chat proxy: a member chats with a chat-configured registry agent; the Worker calls Workers AI with the agent's system prompt, model, temperature, max_tokens, and max_messages history cap. The 20 most recent agent memory deck entries are prepended as system context under the caller's JWT, failing soft (chat unchanged) if the memory table is unavailable |
| `POST /v1/agent/browser-read` | Agent bearer key (same ladder as `/v1/agent/research`) + `browser_direct` capability | Direct browser read: the Worker opens a public page through the Browser Run `BROWSER` binding and returns it as Markdown. Public pages only, no sign-in. Counts against the shared 480-browser-seconds-per-UTC-day budget; 429 when spent |
| `POST /v1/agent/browser-screenshot` | Agent bearer key + `browser_direct` capability | Direct browser screenshot: captures a public page as a PNG, stored in R2 under `browser-screenshots/<task-id>.png`. Same daily budget as `browser-read` |
| `POST /v1/agent/browser-request` | Agent bearer key + `browser_request` capability | File a browser task for the owner to run in a full browser (signed-in sessions, clicking, typing, forms, downloads). State-changing work is flagged `needs_owner_approval` and must not run until the owner says so |
| `POST /v1/agent/browser-task-status` | Agent bearer key (own tasks only) | Poll one browser task: `pending`, `running`, `done` (with `result_text` / `result_summary`), `failed` (with `error`) |
| `POST /v1/browser-tasks/complete` | Member JWT (owner/admin) | Complete a requested browser task with its result. Only `kind: "request"` tasks; direct tasks are completed by the Worker itself |
| `POST /v1/agent/memory` | Agent bearer key + `memory` capability | Add one entry to the shared agent memory deck (`executive.agent_memory_entries`): kind (`fact`/`number`/`decision`/`person`/`quote`/`idea`), title, optional detail/source; stored agent-authored (`created_via='agent_mcp'`) with an `add_memory_entry` audit row. Live: migration step 22 applied 2026-12-12, Worker redeployed, memory tools verified in the MCP listing 2026-12-13 |
| `POST /v1/agent/memory/list` | Agent bearer key + `memory` capability | List memory deck entries, newest first; optional `kind` filter, `limit` clamped 1–100 (default 50) |
| `POST /v1/agent/memory/search` | Agent bearer key + `memory` capability | Substring search across entry title/detail/source, newest first; optional `kind`/`limit`. Query syntax characters are stripped, so the query can never inject PostgREST filters |

| `POST /v1/agent/application-submissions` | Agent bearer key + `application_submissions` capability | Record/update (upsert by `slug`) one grant/program application in `executive.application_submissions` (migration step 26): program, deadline, fee, status, submitted date, confirmation, full packet content, video/link, outcome, source; audit row written. Recording never submits or pays externally; unknown confirmations/dates stay null |
| `POST /v1/agent/application-submissions/list` | Agent bearer key + `application_submissions` capability | List recorded applications, earliest deadline first; optional `status`, `limit` 1–100, `include_packet` |
| `POST /v1/agent/application-submissions/search` | Agent bearer key + `application_submissions` capability | Substring search across slug/program/funder/confirmation/packet/outcome/next action/source; optional `status`/`limit`/`include_packet` |
| `POST /v1/agent/application-submissions/get` | Agent bearer key + `application_submissions` capability | Read one record by `slug`, including full packet content |

Agents can add, list, and search memory entries but never update or
delete them; the owner manages entries in `docs/agent-memory-deck.html`
under her own JWT (RLS manage-only). `docs/investor-tour.html` is the
static guided tour linked from the console and deck headers; it makes
no Worker or database calls.

Verifier and judge use the Workers AI binding when present and fall back
to deterministic heuristics (recorded as model `heuristic-fallback`)
when it is absent or returns unusable output.

## Deploy-time configuration for Phase 2

Set these on the Worker at deploy time. Secret values are entered only
through the Cloudflare dashboard or `wrangler secret put` — never in
this repo, never in chat.

| Name | Kind | Notes |
|---|---|---|
| `SUPABASE_SERVICE_ROLE_KEY` | Worker secret | Supabase service-role key for project `bimmfmydbmooarobilsq`. Used ONLY by the agent routes `POST /v1/agent/research`, `POST /v1/agent/knowledge`, the browser-skill routes, the memory routes `POST /v1/agent/memory[/list|/search]`, and the application-submission routes `POST /v1/agent/application-submissions[/list|/search|/get]` (agents hold no user JWT). Name in code: `SERVICE_KEY_ENV` in both Worker copies |
| `AI` | Workers AI binding | Declared in `executiveagent/wrangler.jsonc` (`"ai": {"binding": "AI"}`). Free allocation; features degrade to heuristics when unavailable |
| `SUPABASE_PUBLISHABLE_KEY` | Worker secret/var | Already required by the document API; also used as the apikey for member-JWT REST calls |
| `EXECUTIVE_OWNER_EMAILS` | Worker secret/var | Already required; gates the member-JWT routes |
| `BROWSER` | Browser Run binding | Declared in `executiveagent/wrangler.jsonc` (`"browser": {"binding": "BROWSER"}`). Powers the direct browser routes; without it they return 503. Free-tier metered; the Worker caps direct use at 480 browser-seconds per UTC day |
| `RESEARCH_BUCKET` | R2 binding | Declared in `executiveagent/wrangler.jsonc` (bucket `researched-knowledge`). Stores documents and browser screenshots |
| `BUILD_SHA` | Worker var | Set at deploy time to the full git commit SHA being deployed; `GET /health` reports it as `build`. It must be injected by the deploy step (wrangler `--var BUILD_SHA:<sha>` or the API deploy metadata), never hand-edited in source, so it cannot silently claim a commit that is not running. Absent or empty, `/health` reports `"build": "unknown"` |

The Phase 1 migrations (`supabase/migrations/20261127_veritas_agents_registry.sql`
and `20261127_veritas_nexus_domain.sql`) must be applied to the live
project before these routes can work; see `supabase/MIGRATIONS.md`.

## Deadline monitor Worker

`cloudflare/executive-deadline-monitor.mjs` is a separate Worker on the
same executive account: a `*/30 * * * *` cron that calls the
token-guarded `public.executive_refresh_due_tasks(text)` RPC and leaves
a receipt in `executive.scheduler_runs`. Its redeploy route is recorded
in `cloudflare/wrangler.deadline-monitor.jsonc` (added 2026-12-13; the
Worker was already running healthily without a repo config). Its
secrets (`EXECUTIVE_SCHEDULER_TOKEN`, `SUPABASE_PUBLISHABLE_KEY`) live
only on the Worker. Never deploy it to the IFund account. Do not
redeploy it from that config as-is: the deployed Worker carries a
config key the repo config does not declare, and a naive redeploy
would drop it and break the monitor (drift audited 2026-12-14,
accept-as-is pending the owner; capture/declare the full deployed
config first).

## Release 2026.12.16-1 (worker update)

Both Workers carry release marker `2026.12.16-1` (`x-executive-worker-release`
header + `release` in `/health`), structured additive error `code` fields,
upstream timeouts (Supabase 10s, Workers AI 30–45s, Browser Run capped),
an isolate-local 240/min-per-IP-per-path abuse guard on the research Worker
(auth and quotas remain the real limits), enriched `/health` (configured
booleans only, never values; non-GET is 405 with `Allow`), content-free
structured 5xx logging, and observability enabled in config. Deploy via the
Cloudflare API with `keep_bindings:["secret_text"]` (research Worker; plain
vars `SUPABASE_URL` + fresh `BUILD_SHA` declared explicitly) and
`keep_bindings:["secret_text","plain_text"]` (deadline monitor, whose
`SUPABASE_PUBLISHABLE_KEY` is a plain-text binding on the deployed Worker —
preserving it in place is what makes redeploy safe). Never delete a
credential to redeploy; update in place.

## Release 2026.12.16-2 (remaining repairs)

Both Workers carry release marker `2026.12.16-2`. Repairs: (1) the
direct-browser budget is reserved atomically in Postgres
(`executive.reserve_browser_budget`, migration step 27) before each
direct call and settled to actual seconds after it — concurrent
calls can no longer race the 480s/day cap; the reservation is
released if the task row cannot be recorded, and the response
reports `budget_reserved` (false only on the pre-migration
read-then-write fallback). (2) `knowledge_entry` and
`research_submission` are now Worker-enforced capability gates
(403 without the flag), and research `owner_id` is derived
server-side from the single active owner membership — a
client-supplied `owner_id` is never honoured. (3) Partial-write
idempotency: `file_knowledge` / `submit_research` /
`add_memory_entry` accept an optional `idempotency_key`; a retry
with the same key resumes the original filing (inserting only what
is missing) or replays it without duplicating rows, audit entries,
or counter bumps. Without a key, a mid-sequence failure rolls back
the primary row where safe and reports `partial`/`rolled_back`.
Submission counters bump atomically
(`executive.increment_agent_submissions`); browser-task completion
is a conditional update (409 on double-complete); verify/judge
report `partial` instead of silently dropping failed writes.
(4) The heuristic verifier fallback is capped at trust 74
(`provisional` at most, `certification_capped` reported) — metadata
alone never certifies; future-dated sources no longer score as
fresh. (5) Documents `DELETE` returns `{deleted, existed, name}` —
deleting an absent document reports `deleted:false, existed:false`
instead of claiming a deletion. Also fixed: the Supabase host check
precedence bug that made it a no-op. Migration step 27
(`20261216_remaining_repairs.sql`, additive only) must be applied
before this release deploys. Deploy via the Cloudflare API with
`keep_bindings:["secret_text"]` (research Worker; plain vars
`SUPABASE_URL` + fresh `BUILD_SHA` declared explicitly) and
`keep_bindings:["secret_text","plain_text"]` (deadline monitor).
Never delete a credential to redeploy.

## Release 2026.12.17-1 (agent write capabilities)

Both Workers carry release marker `2026.12.17-1`. Owner directive
2026-12-17: no agent is read-only. Migration step 29
(`20261217_agent_write_capabilities.sql`, additive, merge-preserve)
grants the baseline write set — `knowledge_entry`,
`research_submission`, `browser_direct`, `browser_request`, `memory`,
`application_submissions` — to all 11 active cloudflare agents
(LINK/PULSE/REACH can now file research; the seven filing specialists
gain browser, memory, and application recording), makes the baseline
the `capabilities` column default, and seeds the
`executive.capabilities` registry. The console registers new agents
with the same set and shows each agent's write capabilities. MCP
`tools/list` is capability-filtered for agent keys. Money/publish
checkpoints unchanged. Deploy via the Cloudflare API with
`keep_bindings:["secret_text"]` (research Worker; plain vars
`SUPABASE_URL` + fresh `BUILD_SHA` declared explicitly) and
`keep_bindings:["secret_text","plain_text"]` (deadline monitor).
Never delete a credential to redeploy.

## Release 2026.12.17-2 (audit repairs)

Both Workers carry release marker `2026.12.17-2`. Audit of #17/#18/#21/#22
repairs: direct-browser URL validation rejects trailing-dot localhost,
single-label intranet and metadata hosts; an unverified knowledge
re-filing can no longer downgrade/overwrite a verified research record
for the same source; documents PUT streams with the 10 MiB cap instead
of buffering unboundedly; console registry shows `none` (not the
baseline set) for agents without capabilities; `/health` answers HEAD
on both Workers. No migration, no binding or checkpoint change. Deploy
via the Cloudflare API with `keep_bindings:["secret_text"]` (research
Worker; plain vars `SUPABASE_URL` + fresh `BUILD_SHA` declared
explicitly) and `keep_bindings:["secret_text","plain_text"]` (deadline
monitor), full observability block declared. Never delete a credential
to redeploy.
