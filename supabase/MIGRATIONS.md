# Supabase Migrations — Ordered Rebuild Manifest

The canonical schema for the Executive Agent is spread across **two**
migration directories. Both directories are canonical and preserved:

- `executiveagent/supabase/migrations/` — the nested (original) directory
- `supabase/migrations/` — the repository-root directory

**New migrations go in the root `supabase/migrations/` directory.**

Canonical Supabase project ref: `bimmfmydbmooarobilsq` (the dedicated
ExecutiveAgent project — never the Interplanetary Fund database).

To rebuild a scratch / new project, or to recover from disaster, apply the
files below **in the order listed**. See `rebuild.sh` in this directory,
which applies exactly this manifest.

## Apply order

### 1. `executiveagent/supabase/migrations/20261126_executive_core.sql`

- **Purpose:** Creates the `executive` schema and its 15 domain tables
  (agents, tasks, sources, knowledge, decisions, organizations, people,
  funding_opportunities, funding_commitments, communications, capabilities,
  integrations, training, audit_log, owner_emails), including the
  `executive.owner_emails` allowlist used by the original owner-read RLS
  policies.
- **Prerequisites:** None. This is the first migration.
- **Header status:** Applied 2026-11-26 to project `bimmfmydbmooarobilsq`.

### 2. `supabase/migrations/20261126_executive_foundation.sql`

- **Purpose:** Creates `public.executive_memberships`, the
  `public.executive_can()` authorization function, and the public
  research / opportunities / skills / audit tables
  (`public.executive_research`, `public.executive_opportunities`,
  `public.executive_skills`, `public.executive_audit_events`) with RLS
  enabled and their policies.
- **Prerequisites:** None strictly in SQL, but it is applied after the core
  migration in the canonical order; later migrations depend on the
  memberships table and `public.executive_can()` defined here.
- **Header status:** Baseline captured 2026-11-26 from the deployed schema.

### 3. `supabase/migrations/20261126_align_executive_member_rls.sql`

- **Purpose:** Replaces the executive-schema `owner_read` policies with
  policies based on `public.executive_can('read')`, aligning the
  `executive` schema with verified Supabase Auth memberships.
- **Prerequisites:** Requires `public.executive_can(text)` and
  `public.executive_memberships` from
  `20261126_executive_foundation.sql` (step 2). The `executive` schema
  tables it re-policies come from step 1.
- **Header status:** Applied 2026-11-26 to project `bimmfmydbmooarobilsq`.

### 4. `supabase/migrations/20261127_repair_audit_log_target_columns.sql`

- **Purpose:** Repair added 2026-11-27. Adds `target_type` and
  `target_id` to `executive.audit_log` at the point in the apply order
  where they are first needed: the member write policies (step 5) close
  with an audit insert naming both columns, but the core migration
  creates `audit_log` without them and they were previously only added
  by the reconcile migration (step 8). Idempotent — a no-op wherever the
  reconcile migration has already run, including the live project.
- **Prerequisites:** Requires the core schema (step 1, for
  `executive.audit_log`).
- **Header status:** Source-only; not separately applied to the live
  project (no-op there by design).

### 5. `supabase/migrations/20261126_member_write_policies.sql`

- **Purpose:** Adds member insert / update / delete policies for the
  `executive` tables — write access via `public.executive_can('write')`
  for writable tables, and `public.executive_can('manage')` for governed
  tables (decisions, funding_commitments) and deletes.
- **Prerequisites:** Requires the core schema (step 1) and the foundation
  migration (step 2, for `public.executive_can()`).
- **Header status:** Applied 2026-11-26.

### 6. `supabase/migrations/20261126_grant_member_dml.sql`

- **Purpose:** Grants `insert, update, delete` on the twelve executive
  operations tables to `authenticated`. Added on the main line after the
  Phase A acceptance found that only `SELECT` had been granted, so every
  member write policy from step 5 was unreachable and writes failed with
  a privilege error instead of passing through RLS. RLS remains the real
  gate; this supplies the privilege half for all twelve tables at once.
- **Prerequisites:** Requires the core schema (step 1, for the twelve
  tables), the foundation migration (step 2), the member write policies
  it makes reachable (step 5), and the audit-log target columns
  (step 4): the migration closes with an audit insert naming
  `target_type` / `target_id`. Placed immediately after step 5 for that
  reason.
- **Header status:** Applied 2026-11-26 (per its header, by the Base44
  Superagent directly).

### 7. `supabase/migrations/20261126_enable_member_task_writes.sql`

- **Purpose:** Grants `insert, update` on `executive.tasks` to the
  `authenticated` role. PostgreSQL requires both table privileges and an
  RLS policy for member task writes; this supplies the privilege half.
  No grant is made to `anon`.
- **Prerequisites:** Requires the core schema (step 1, for
  `executive.tasks`) and the member write policies (step 5).
- **Header status:** Applied 2026-11-26.

### 8. `supabase/migrations/20261126_reconcile_canonical.sql`

- **Purpose:** Establishes one canonical home per domain: turns
  `public.executive_audit_events` into a **view** over
  `executive.audit_log`, turns `executive.funding_opportunities` into a
  **view** over the canonical `public.executive_opportunities`, and drops
  the retired `executive.owner_emails` allowlist (memberships become the
  only authorization source of truth).
- **Prerequisites:** Requires the core migration (step 1) and the
  foundation migration (step 2).
- **Header status:** Applied 2026-11-26 to project `bimmfmydbmooarobilsq`.
- **Caution:** This migration drops and recreates objects, so re-running
  the rebuild against the production project is **not** a no-op. See the
  safety note in `rebuild.sh`.

### 9. `supabase/migrations/20261126_executive_appointments_correspondence.sql`

- **Purpose:** Adds `executive.appointments` (meetings linked to people
  and organizations, with status/outcome/follow-up) and an
  `organization_id` link on `executive.communications`, with indexes and
  member RLS policies (read for members, write for writers, delete for
  manage). Backs the console's Appointments & correspondence tab.
- **Prerequisites:** Requires the core schema (step 1, for
  `communications`, `people`, `organizations`) and the foundation
  migration (step 2, for `public.executive_can()`). Placed after the
  reconcile migration (step 8) so it builds on the canonical schema.
- **Header status:** Applied directly 2026-11-26 (per its header; the
  project's migration endpoint was returning errors, so it was applied
  with direct SQL).

### 10. `supabase/migrations/20261126_executive_deadline_monitor.sql`

- **Purpose:** Adds `executive.deadline_alerts` (persisted per-task
  due/overdue alerts) and `executive.scheduler_credentials` (digest-only
  scheduler tokens), the internal `executive.refresh_deadline_alerts()`
  function, and the token-guarded public RPC
  `public.executive_refresh_due_tasks(text)` that the Cloudflare
  deadline-monitor Worker's cron trigger calls every 30 minutes.
- **Prerequisites:** Requires the core schema (step 1, for
  `executive.tasks`) and the foundation migration (step 2, for
  `public.executive_can()`). The scheduler credential row itself is
  provisioned out of band and is never in this repository.
- **Header status:** Applied directly 2026-11-26 and verified separately
  (per its header).

### 11. `supabase/migrations/20261126_executive_scheduler_execution_receipts.sql`

- **Purpose:** Adds `executive.scheduler_runs` (one receipt row per
  scheduler execution, member-readable) and replaces
  `public.executive_refresh_due_tasks(text)` so each run also records a
  receipt. Backs the console overview's "last scheduled run" line.
- **Prerequisites:** Requires the deadline monitor migration (step 10):
  it redefines that step's RPC and reads the credentials table that step
  creates. It must stay immediately after step 10 in the order.
- **Header status:** Applied directly 2026-11-26 (per its header).

### 12. `supabase/migrations/20261126_recording_contract.sql`

- **Purpose:** The one supported write path for research findings:
  `public.executive_record_finding()` validates verification state and
  confidence, deduplicates sources by URL (backed by a new unique index
  on `executive.sources(url)`), writes the knowledge entry and an audit
  row in one transaction; `public.executive_record_artifact()` does the
  same for research artifacts. The console's Knowledge tab records
  findings through this contract.
- **Prerequisites:** Requires the core schema (step 1, for `sources`,
  `knowledge`, `audit_log`), the foundation migration (step 2, for
  `public.executive_can()` and `public.executive_research`), the
  audit-log target columns (step 4; its audit inserts name them), and
  the reconcile migration (step 8): both functions read the actor's
  email from the `executive.owner_directory` view that step 8 creates.
  That view dependency is why this step sits after reconcile.
- **Header status:** Applied 2026-11-26 (per its header, by the Base44
  Superagent).

### 13. `supabase/migrations/20261127_veritas_agents_registry.sql`

- **Purpose:** Veritas agents registry (added after the 2026-11-26
  canonical set).
- **Prerequisites:** Requires the canonical set above, in particular the
  reconcile migration (step 8).

### 14. `supabase/migrations/20261127_veritas_nexus_domain.sql`

- **Purpose:** Veritas Nexus domain schema (added after the 2026-11-26
  canonical set).
- **Prerequisites:** Requires the canonical set above, in particular the
  reconcile migration (step 8) and the Veritas agents registry (step 13).

### 15. `supabase/migrations/20261128_register_michelle_rogers_agent.sql`

- **Purpose:** Registers the "Michelle Rogers — Executive Agent" row in
  `executive.agents` (active, category `executive`, host `cloudflare`)
  so the autonomous knowledge-entry route (`POST /v1/agent/knowledge`)
  has its own registry identity, and adds a partial unique index on
  `public.executive_research(source_url)` so the endpoint's
  dedupe-by-source_url rule is backed by the database. The row carries
  **no key material**: `api_key_hash` / `api_key_hint` stay NULL and are
  set at activation time, out of band (see the Activation runbook in
  `executiveagent/docs/AGENT_KNOWLEDGE_ENTRY.md`).
- **Prerequisites:** Requires the core schema (step 1, for
  `executive.agents`), the foundation migration (step 2, for
  `public.executive_research`), the audit-log target columns (step 4;
  its audit insert names them), and the Veritas agents registry
  (step 13, for the registry columns and category check). Before
  applying live, run the duplicate-`source_url` pre-check in the file
  header: pre-existing duplicates would make the unique index fail.
- **Header status:** Applied live (verified 2026-12-13). The earlier
  source-only label was manifest drift: the agent row was verified live
  2026-11-30 (see step 16's header), and on 2026-12-13 the file's other
  effect was verified live too — the partial unique index
  `executive_research_source_url_key` on
  `public.executive_research(source_url) WHERE (source_url IS NOT NULL)`
  exists in `pg_indexes`. Both effects are live, so this step is
  recorded applied-live; do not re-apply it as a pending step.

### 16. `supabase/migrations/20261130_set_michelle_rogers_agent_parameters.sql`

- **Purpose:** Sets the chat Parameters for the "Michelle Rogers — Executive Agent" registry row in `executive.agents`: a `system_prompt` grounded in the repo's standing briefs, `model` corrected to the Worker's actual Workers AI model at the time (`@cf/meta/llama-3.1-8b-instruct` — superseded 2026-11-30 by step 18, which moved the row to `@cf/meta/llama-3.1-8b-fast-v2`, the Worker's current default), and `temperature` 0.7, `max_tokens` 4096, `max_messages` 20, `sort_order` 0, `requires_user_context` false, `is_active` true set explicitly (previously silent defaults); `tools` stays `[]` (chat performs no tool execution). `api_key_hash` / `api_key_hint` are untouched and stay NULL until activation.
- **Prerequisites:** Requires the Veritas agents registry columns (step 13) and the registration row (step 15).
- **Header status:** Applied live 2026-11-30 to project `bimmfmydbmooarobilsq` and verified by re-reading the row; audit row `set_agent_parameters` recorded.

### 17. `supabase/migrations/20261130_grant_audit_log_sequence.sql`

- **Purpose:** Grants `USAGE, SELECT` on the `executive.audit_log_id_seq` sequence to `service_role`. Root cause found live 2026-11-30: knowledge filings via `POST /v1/agent/knowledge` wrote their knowledge, research, and counter rows, but the Worker's `audit_log` insert failed with PostgREST 403 "permission denied for sequence audit_log_id_seq" — the service role held INSERT on every `audit_log` column and the service RLS policy allowed it, but held no privilege on the sequence behind the `id` default. A filing made after this grant must report `audit_stored: true` in its 201 response.
- **Prerequisites:** Requires the core schema (step 1, for `executive.audit_log` and its `id` sequence).
- **Header status:** Applied live 2026-11-30 to project `bimmfmydbmooarobilsq` and verified with `has_sequence_privilege('service_role', 'executive.audit_log_id_seq', 'USAGE')` / `('SELECT')` = true.

### 18. `supabase/migrations/20261130_set_michelle_rogers_agent_model_fast_v2.sql`

- **Purpose:** Moves the "Michelle Rogers — Executive Agent" registry row's `model` to `@cf/meta/llama-3.1-8b-fast-v2`, the Worker's current default. Root cause found live 2026-11-30: console agent chat returned 502 on every message because `env.AI.run` threw `AiError 5028` — `@cf/meta/llama-3.1-8b-instruct` resolves to a deprecated variant; the account-level Workers AI REST API silently routes the same id to the fast-v2 model. Step 16 had set the row to the deprecated name; this migration corrects it. The old model name must not be reintroduced: `workersAiModel()` passes any `@cf/` value through unchanged.
- **Prerequisites:** Requires the Veritas agents registry columns (step 13) and the registration row (step 15).
- **Header status:** Applied live 2026-11-30 to project `bimmfmydbmooarobilsq`.

### 19. `supabase/migrations/20261201_browser_skill.sql`

- **Purpose:** Creates the browser-skill tables: `executive.browser_tasks` (one row per direct read/screenshot and per requested task, so every browser action is auditable by agent, URL, goal, and result) and `executive.browser_usage_daily` (one row per UTC date, the account-wide direct-browser spend the Worker checks before every direct call; hard cap 480 browser-seconds per day, inside the Workers Free 10-minute daily allowance, so direct use can never incur a charge). Backs the MCP tools `browser_read`, `browser_screenshot`, `request_browser`, `browser_task_status`, `complete_browser_task` and the REST routes `/v1/agent/browser-read`, `/v1/agent/browser-screenshot`, `/v1/agent/browser-request`, `/v1/agent/browser-task-status`, `/v1/browser-tasks/complete`.
- **Prerequisites:** Requires the core schema (step 1, for `executive.agents`, which `browser_tasks.agent_id` references).
- **Header status:** Applied live 2026-12-01 via the Supabase helper and verified with a live `browser_read` / `browser_screenshot` / `request_browser` round trip.

### 20. `supabase/migrations/20261201_browser_skill_grants.sql`

- **Purpose:** Grants `select, insert, update, delete` on `executive.browser_tasks` and `executive.browser_usage_daily` to `service_role`. Found live 2026-12-01: the Worker's `browser_read` returned "Browser budget unavailable" because the service role held no privilege on the new tables (new Supabase tables get grants only for `postgres`). Only `service_role` gets access: the console does not read these tables in v1, and the owner completes tasks through the Worker (service key), not through a member JWT.
- **Prerequisites:** Requires step 19 (the tables it grants on).
- **Header status:** Applied live 2026-12-01 and verified with a live `browser_read`.

### 21. `supabase/migrations/20261201_register_executive_agent_skills.sql`

- **Purpose:** Registers the five Executive Agent knowledge skills — `business-law`, `economics`, `investing`, `psychology`, `social-engineering` — in `public.executive_skills` (one row each: slug, title, version, description, repo path as `storage_key`, filing department and capability flag in `config`, `enabled` true) and merges their capability flags (`business_law`, `economics`, `investing`, `psychology`, `social_engineering`) into the "Michelle Rogers — Executive Agent" row's `capabilities` jsonb, preserving the existing `knowledge_entry` / `research_submission` flags. The flags are registry records, not server-enforced gates: the Worker does not check them and no route depends on them; the discipline lives in each `executiveagent/skills/<name>/SKILL.md`. No key material is touched. The browser skill is deliberately NOT registered here — its tools and flags are Worker-enforced and predate this registry.
- **Prerequisites:** Requires the foundation migration (step 2, for `public.executive_skills`) and the registration row (step 15). The migration fails rather than silently flagging nobody if the agent row is absent.
- **Header status:** Applied live 2026-12-13 with the owner's explicit
  go-ahead (hosted-only agent direction). Verified after apply: 5 rows
  in `public.executive_skills` (business-law, economics, investing,
  psychology, social-engineering — the browser skill remains
  deliberately unregistered), the 5 capability flags merged into the
  Executive Agent row alongside the existing flags, and the
  `register_skills` audit row written. The migration is idempotent
  (`ON CONFLICT (slug) DO UPDATE`), so a rebuild re-apply is safe.

### 22. `supabase/migrations/20261212_agent_memory_entries.sql`

- **Purpose:** Creates `executive.agent_memory_entries` — the shared
  agent memory deck behind `docs/agent-memory-deck.html` and the
  Worker memory tools (`add_memory_entry`, `list_memory_entries`,
  `search_memory_entries`; REST `POST /v1/agent/memory`,
  `/v1/agent/memory/list`, `/v1/agent/memory/search`). Entries are
  kind-tagged (`fact`, `number`, `decision`, `person`, `quote`,
  `idea`) with exactly one author: the owner via the deck
  (`created_by`, `created_via='owner_deck'`) or an agent via the
  Worker (`created_by_agent_id`, `created_via='agent_mcp'`). RLS is
  manage-only for members (active owner/admin via
  `public.executive_can('manage')`), deck inserts must be the caller's
  own rows, and `service_role` has full access for the Worker. Also
  merges `capabilities.memory = true` into the "Michelle Rogers —
  Executive Agent" row — a Worker-enforced gate, unlike the step-21
  registry flags. `executive.knowledge` was deliberately not reused:
  its department/topic/verification semantics and broader member RLS
  do not fit owner-and-agent memory.
- **Prerequisites:** Requires the core schema (step 1, for
  `executive.agents` and `executive.audit_log`), the foundation
  migration (step 2, for `public.executive_can()`), the audit-log
  target columns (step 4; its audit insert names them), and the
  registration row (step 15). The migration fails rather than
  silently flagging nobody if the agent row is absent.
- **Header status:** Applied live 2026-12-12 with the owner's
  explicit go-ahead (step 22 applied on its own; step 21 remains
  unapplied). Verified after apply: table present, RLS on, 5
  policies, anon has no select privilege, and
  `capabilities.memory = true` on the Executive Agent row. The deck
  page uses the table directly; the Worker memory routes/tools and
  chat recall additionally need the Worker redeploy to go live.
  (Step 21, left unapplied at that time, was applied live 2026-12-13;
  see its entry.)


### 23. `supabase/migrations/20261127_executive_opportunities_next_action.sql`

- **Purpose:** Adds the `next_action` text column to
  `public.executive_opportunities` (additive, `ADD COLUMN IF NOT
  EXISTS`). The console's Funding section selects `next_action`, but
  the live table came from the foundation migration (step 2), whose
  definition has no such column; the reconcile migration (step 8)
  already treats `next_action` as part of the canonical shape.
- **Prerequisites:** Requires the foundation migration (step 2, for
  `public.executive_opportunities`).
- **Header status:** Applied live (verified 2026-12-13: the
  `next_action` column exists on `public.executive_opportunities`).
  This file was manifest drift until 2026-12-13 — on disk since
  2026-11-27 but listed in no manifest. It is appended as step 23
  rather than inserted at its chronological position so existing step
  numbers do not change; the statement is idempotent and independent
  of steps 3–22, so append order is safe for a rebuild.

### 24. `supabase/migrations/20261213_agent_identity_prompts.sql`

- **Purpose:** Prepends a second-person identity anchor ("You are
  ECHO — IFund Communications Agent, ... never describe yourself as a
  generic AI assistant.") to the ten IFund specialist `system_prompt`s
  in `executive.agents`, leaving duties/guardrails text untouched.
  The specialist prompts were seeded DB-direct in the third person
  ("ECHO is the IFund communications agent: ...") with no identity
  line; in signed-in verification 2026-12-13 six specialists answered
  as a generic "AI assistant" instead of naming themselves (the other
  four carry the identical defect — the split is stochastic). Keyed by
  `role` + `host`, idempotent via a `not like 'You are%'` guard; no
  key material touched. This also puts the specialist prompts under
  version control for the first time.
- **Prerequisites:** Requires the core schema (step 1, for
  `executive.agents` and `executive.audit_log`). On a fresh rebuild
  the specialist rows may not exist yet (seeded DB-direct); the
  updates then affect zero rows and must be re-applied after seeding.
- **Header status:** Applied live 2026-12-13 (see verification in the
  repair record); idempotent, safe to re-apply.

### 25. `supabase/migrations/20261215_register_browser_skill.sql`

- **Purpose:** Registers the browser skill as the sixth row in
  `public.executive_skills` (slug `browser`, enabled, repo path as
  `storage_key`; config records both capability flags, the five
  Worker browser tools, and the hard 480 browser-seconds/UTC-day
  cap) and merges `browser_direct` + `browser_request` into the
  Michelle Rogers — Executive Agent capabilities. Step 21 registered
  the five knowledge skills and deliberately excluded browser; the
  owner decided 2026-12-15 (plan Q6) to register it so the registry
  matches `executiveagent/skills/README.md` and the live capability.
  The flags were already present live (Worker-enforced, 403 without
  them), so the flag merge is a no-op live and a repair on rebuild.
- **Prerequisites:** Requires the core schema (step 2, for
  `public.executive_skills`) and the agent registration (step 15);
  fails rather than flagging nobody if the agent row is absent.
- **Header status:** Applied live 2026-12-15 (registry verified
  6 rows, all enabled, after); idempotent, safe to re-apply.

### 26. `supabase/migrations/20261215_application_submissions.sql`

- **Purpose:** Creates `executive.application_submissions` — the
  structured record of every grant/program application (slug,
  program, funder, award, deadline, fee amount/status, status,
  submitted date/time, confirmation, full `packet_content`,
  packet source, video/link, outcome, next action, source) behind
  the Worker routes `POST /v1/agent/application-submissions[/list|/search|/get]`
  and the MCP tools `record_application_submission`,
  `list_application_submissions`, `search_application_submissions`
  (upsert by slug, so status/outcome can progress). RLS is
  manage-only for members; `service_role` has full access for the
  Worker; no anon. Also merges
  `capabilities.application_submissions = true` into the Michelle
  Rogers — Executive Agent row — a Worker-enforced gate like
  `memory`. The memory deck was deliberately not reused (5,000-char
  detail cap, no submission kind, no structured deadline/fee/status
  fields), nor `executive.submissions` (Veritas award judging), nor
  `public.executive_opportunities` (opportunity research, no packet
  or confirmation). **Packet content/backfill rows are not in this
  public repo** (owner application copy + contact details, like the
  owner bootstrap); records are written live through the Worker.
- **Prerequisites:** Requires the core schema (step 1, for
  `executive.agents` and `executive.audit_log`), the foundation
  migration (step 2, for `public.executive_can()`), the audit-log
  target columns (step 4), and the registration row (step 15).
- **Header status:** Applied live 2026-12-15 (owner-approved);
  verified after apply: table present, RLS on, 5 policies, anon has
  no select privilege, `capabilities.application_submissions = true`
  on the Executive Agent row. The Worker routes/tools additionally
  need the Worker redeploy to go live.

### 27. `supabase/migrations/20261216_remaining_repairs.sql`

- **Purpose:** Remaining-repairs release 2026.12.16-2 database half,
  additive only. Adds `executive.reserve_browser_budget(date,int,int)`
  and `executive.settle_browser_budget(date,int)` (atomic
  reserve/settle for the 480 browser-seconds/day cap, replacing the
  Worker's read-then-write race),
  `executive.increment_agent_submissions(uuid)` (atomic counter
  bump), and idempotency keys for the multi-row filing paths:
  `research_entries.idempotency_key`, `knowledge.agent_id` +
  `knowledge.idempotency_key`, and
  `agent_memory_entries.idempotency_key`, each with a partial unique
  index on (agent, key) where the key is not null. RPC execute is
  granted to `service_role` only (revoked from public/anon/
  authenticated). No existing row changes; no credential touched.
- **Prerequisites:** Core schema (step 1), research vault (step 14),
  browser tables (step 19), memory entries (step 22). Apply BEFORE
  deploying Worker release 2026.12.16-2; the Worker degrades to the
  old budget path if the reserve RPC is absent, but knowledge filing
  writes `knowledge.agent_id` and needs the column.
- **Header status:** Applied live 2026-12-16 (owner go-ahead for the
  remaining-repairs track); verified after apply (functions present,
  reserve/settle round trip, columns + partial unique indexes
  present). Idempotent, safe to re-apply.

### 28. `supabase/migrations/20261217_ifund_growth_desk.sql`

- **Purpose:** Owner-only funding and marketing research topics, an atomic manual filing fallback, and a paused, uncredentialed IFund Marketing Research registry row.
- **Status:** Source only. Apply only on the ExecutiveAgent project with release authorization. Apply this before the dependent Worker and GitHub Pages release.

### 29. `supabase/migrations/20261217_agent_write_capabilities.sql`

- **Purpose:** Baseline write capabilities for every agent (owner directive 2026-12-17: no agent is read-only). Merge-preserve grant of `knowledge_entry`, `research_submission`, `browser_direct`, `browser_request`, `memory`, and `application_submissions` to the 11 active cloudflare agents; column default becomes the baseline set so new agents are never read-only; `executive.capabilities` registry seeded. Paused/unkeyed rows untouched. Money/publish checkpoints unchanged.
- **Status:** Applied live 2026-12-17 with release 2026.12.17-1 (owner go-ahead); read back per agent after apply. Idempotent, safe to re-apply.

## DO NOT APPLY

### `executiveagent/supabase/migrations/20231123_init.sql`

**Do not apply this file.**

- It is **superseded** by `20261126_executive_core.sql` — its own header
  says so.
- It was **never applied** to project `bimmfmydbmooarobilsq`.
- It is **not valid PostgreSQL**: it uses statements such as
  `enable row level security on <table>`, which is not a statement.
- It is retained in the repository for history only.

## Notes

- **Owner bootstrap is deliberately not in this repository.** The
  foundation migration (`20261126_executive_foundation.sql`) explains why:
  owner membership bootstrap is deployed separately in the private
  database, conditioned on Supabase verified email identity and an
  owner-only allowlist. Do not put owner addresses or API secrets in this
  public repository.
- **Live-applied status is per-step in each entry above**, taken from the file's own header and the verification notes cited there. Steps 1–3, 5–27 are recorded applied live (step 15 verified whole-file live 2026-12-13, step 21 applied live 2026-12-13, step 22 applied live 2026-12-12, step 23 verified live 2026-12-13, step 24 applied live 2026-12-13, step 25 applied live 2026-12-15, step 26 applied live 2026-12-15, step 27 applied live 2026-12-16); step 4 is source-only by design — a no-op wherever the reconcile migration has already run. Nothing in this repository independently re-verifies the live project's current state beyond the headers and the live checks cited in each entry.
- **Manifest drift reconciled 2026-12-13:** `supabase/migrations/20261127_executive_opportunities_next_action.sql` was on disk but in no manifest; it is now step 23 here, in `supabase/rebuild.sh`, and in `tests/helpers/pglite.mjs`, with its live status verified (see its entry).
- **Migration tracker reality (verified 2026-12-13):** `supabase_migrations.schema_migrations` on the live project holds only 5 versions, all from 2026-11-26 (`20261126000000`, `20261126131900`, `20261126132200`, `20261126134000`, `20261126134500`). Everything after 2026-11-26 was applied outside the tracker (direct SQL via the Supabase helper), so the tracker does **not** reflect live state. This manifest is the rebuild order of record; do not infer "not applied" from a missing tracker row.
- **Both migration directories are canonical and preserved.** New
  migrations go in the root `supabase/migrations/` directory.
- **Never edit an applied migration.** If the schema needs to change, add
  a new migration file instead.
