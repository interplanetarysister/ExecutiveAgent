# Agent Creation Runbook — End to End

How a new agent is created on the ExecutiveAgent platform, from nothing
to live-verified in role. This is the repeatable process distilled from
how the existing agents were actually created: the Executive Agent
(registered by migration, 2026-11-28), LINK / PULSE / REACH (registry
rows + key rotation, 2026-12-01), and the seven specialists NEXUS,
STORY, ORBIT, POLARIS, FORGE, ECHO, DISCOVER (registration + first key
mint, 2026-12-01; hashes set and keys verified against the Worker MCP
endpoint, 2026-12-13). Skills were created the same way: a `SKILL.md`
file plus a registration migration (five knowledge skills registered
live 2026-12-13; the browser skill's tools and flags predate the skills
registry).

Platform facts this runbook assumes (verify before relying on them —
they are state, not law):

- Registry: `executive.agents` in Supabase project
  `bimmfmydbmooarobilsq` (the dedicated ExecutiveAgent project — never
  the Interplanetary Fund database). 12 rows at last verification
  (2026-12-13): 11 cloudflare-host agents with key hashes set, plus
  the Base44 row with no hash.
- Worker: `executive-agent-research` on the executive Cloudflare
  account (`ab53799fa1a2189dd6aee605504c9fa4` — never the iFund
  account). Canonical source `cloudflare/executive-agent-research.mjs`;
  the nested copy `executiveagent/src/research-worker.mjs` is what
  wrangler ships and must stay byte-identical (see
  `cloudflare/README.md`).
- Console: `docs/index.html` (GitHub Pages). The Agents section reads
  the registry directly; there is no separate console-side agent list
  to maintain.
- MCP endpoint: `https://executive-agent-research.michelle-rogers-executive.workers.dev/mcp`
  (see `executiveagent/docs/MCP_ENDPOINT.md`).

## Standing rules (apply at every step)

- **Definition of done (owner rule, 2026-12-13):** "Creating a PR is
  never completing a task." An agent is done only when it is **merged +
  deployed + live-verified in the intended role** — the agent itself
  completes a real action on the live system — or explicitly blocked
  with the exact blocker and who unblocks it. PR-created,
  merged-not-deployed, deployed-not-verified, and locally-tested are
  not done.
- **Hosted-only (2026-12-13):** agents run on hosted infrastructure
  the owner already has — Cloudflare Workers AI for inference, the
  ExecutiveAgent Worker, Supabase. No step in this runbook may depend
  on self-hosting (local LLM endpoint, on-device hosting, a
  Codex-hosted backend). `host` is `cloudflare`, `runtime` is
  `cloudflare-workers`.
- **Free-tier only.** No paid service, model, or API without the
  owner's explicit approval. Workers AI free allocation; the direct
  browser budget is capped in the Worker at 480 browser-seconds per
  UTC day so it can never incur a charge.
- **Secrets never in Git, files, logs, or chat.** The database holds
  only the SHA-256 hash + a display hint. Plaintext exists in exactly
  one place at a time: a mode-0600 transfer file until the key is
  vaulted, then the vault only. Transfer copies are deleted **after**
  vaulting is verified — never before (see step 10).
- **Database changes are additive and reconciled only.** New migration
  file in root `supabase/migrations/`, never edit an applied
  migration, and keep the three manifest copies in agreement:
  `supabase/MIGRATIONS.md`, `supabase/rebuild.sh`, and
  `tests/helpers/pglite.mjs`. The Supabase migration tracker does not
  reflect live state (everything after 2026-11-26 was applied outside
  it); the manifest is the rebuild order of record.

## The checklist

Work the steps in order. A step is complete only with its evidence —
"should work" is not evidence.

### 1. Registry row

Create the row in `executive.agents` with **no key material**
(`api_key_hash` / `api_key_hint` stay NULL; a NULL hash matches
nothing, which is the safe default). Two proven paths:

- **Migration (preferred for a permanent agent):** a new file in
  `supabase/migrations/` following
  `20261128_register_michelle_rogers_agent.sql` — `insert ... on
  conflict (name, host) do nothing`, plus an `executive.audit_log`
  row recording the registration. Add the manifest entry (all three
  copies) in the same change. Apply live only with the owner's
  explicit go-ahead; until then it is source-only and must say so.
- **Console form:** the Agents section's "Register an agent" form
  (name, purpose, runtime, category, model, system prompt) inserts
  directly under the member's JWT. It sets no host, status,
  capabilities, or key — those still need steps 2–5 out of band, and
  the insert is not recorded in the repo. Use it for a quick row, not
  as the record of creation.

Fields to set deliberately, not by default: `name` (unique per host),
`role`, `host = 'cloudflare'`, `workspace`, `status = 'active'`,
`purpose`, `runtime = 'cloudflare-workers'`, `description`, `notes`
(state where the key will live and that no key material is in the
repo). Verify: the row reads back with the intended values and NULL
hash.

### 2. Identity and model (chat configuration)

An agent members can talk to carries chat configuration on the same
row (the "Version A" field set added by
`20261127_veritas_agents_registry.sql`):

- `category` — one of `executive`, `research`, `compliance`,
  `evaluation` (check constraint), or NULL for a filing-only agent.
- `system_prompt` — the agent's identity in its own voice. Presence of
  a system prompt is what puts the agent in the console chat picker;
  no prompt, no chat entry.
- `model` — a Workers AI id the Worker passes through unchanged.
  Current default: `@cf/meta/llama-3.1-8b-fast-v2`. **Never**
  `@cf/meta/llama-3.1-8b-instruct`: it resolves to a deprecated
  variant and chat fails with `AiError 5028` (found live 2026-11-30;
  see `supabase/MIGRATIONS.md` step 18). A non-`@cf/` name is mapped
  to the default by the Worker — do not rely on that silently.
- `temperature`, `max_tokens`, `max_messages`, `sort_order` (console
  ordering), `requires_user_context`, `is_active` (`false` = chat
  off, shown as such in the console), `tools` (stays `[]` — chat
  performs no tool execution).

Set these in the registration migration or a follow-up parameters
migration (the Executive Agent's were set by
`20261130_set_michelle_rogers_agent_parameters.sql`, then corrected by
the fast-v2 migration). Verify by re-reading the row; record an audit
row for the change.

### 3. Key mint

Mint a fresh random key per agent — never share a key between agents,
never reuse a retired one. Proven shape: 48 bytes of entropy, 64
characters. Compute the SHA-256 hex digest locally. The plaintext
goes to exactly one mode-0600 transfer file in the **bare-key
format**: an identifying header, a "copy only the line below"
instruction, then the key alone on its own line with no label (a
labeled key line caused vault paste failures on 2026-12-01). The hash
+ hint (last 4 characters) may be kept in a separate mode-0600 hashes
file for the flip in step 5. Nothing else records the key.

### 4. Vault

The owner pastes the key from the transfer file into the Secure Vault
through the connector capture flow, creating the agent's own
connection (provider naming pattern `executive-agent-<role>`, bearer
header, host `executive-agent-research.michelle-rogers-executive.workers.dev`),
with a connector doc + client alongside the existing per-agent
connectors. This step is the owner's physical action; an agent cannot
vault its own key. Until it happens, the transfer file is the **only**
copy of the key — it must not be deleted, moved into Git, or copied
anywhere else.

### 5. Flip the hash and prove the key

Set `api_key_hash` / `api_key_hint` on the registry row (out of band,
never in a migration or commit):

```sql
update executive.agents
   set api_key_hash = '<sha256 hex of the key>',
       api_key_hint = '<last 4 characters of the key>'
 where name = '<agent name>' and host = 'cloudflare';
```

Order matters. For a **rotation**, vault first, then flip: the old
key keeps working until the flip, and the vaulted copy is proven the
moment the flip lands. For a **first mint**, the hash may be set
before vaulting (the seven specialists were flipped and verified
2026-12-13 with vaulting still pending) — but then the transfer file
remains the only plaintext copy and step 10 stays blocked until
step 4 completes.

Prove it immediately: `initialize` + `tools/list` against the MCP
endpoint with the agent's key returns exactly the agent-key tool set
the agent's capabilities allow. A 401 after a flip means the vaulted
value differs from the minted key (bad paste, wrong file) — test the
transfer-file key directly against the endpoint to isolate registry
vs vault, and do **not** flip the registry back.

### 6. Capability flags

`executive.agents.capabilities` is a jsonb map. Merge new flags with
`||` so existing flags survive (the pattern in
`20261201_register_executive_agent_skills.sql` and
`20261212_agent_memory_entries.sql`); never overwrite the map
wholesale. Know which kind each flag is:

- **Worker-enforced gates** — without the flag the route returns 403:
  `browser_direct` (direct browser read/screenshot),
  `browser_request` (file/poll owner browser tasks), `memory`
  (shared memory deck add/list/search), `application_submissions`
  (application record/list/search/get), and — since release
  2026.12.16-2 — `knowledge_entry` (`POST /v1/agent/knowledge` /
  `file_knowledge`) and `research_submission`
  (`POST /v1/agent/research` / `submit_research`). Research filings
  derive `owner_id` server-side from the single active owner
  membership; a client-supplied `owner_id` is ignored.
- **Registry records** — the Worker does not check them; they record
  what the agent holds and the discipline lives in the skill/brief:
  the knowledge-skill flags (`business_law`, `economics`,
  `investing`, `psychology`, `social_engineering`).

Baseline write set (owner directive 2026-12-17, migration step 29,
release 2026.12.17-1): **no agent is read-only.** Every active agent
holds `knowledge_entry`, `research_submission`, `browser_direct`,
`browser_request`, `memory`, and `application_submissions`; what an
agent writes is scoped by its role and the user's direction, not by
withholding the write path. The column default and console
registration give new agents the same set. This supersedes the former
least-privilege split (filing-only specialists, browse-only
LINK/PULSE/REACH, Executive-only `memory`). Money/publish checkpoints
are unchanged: application recording never submits or pays externally,
direct browser reads public pages only within the shared daily budget,
and state-changing browser work requires owner approval. Verify both
ways: a permitted tool succeeds, and `tools/list` advertises only the
tools the calling agent can use.

### 7. Skill file (if the agent holds a skill)

A skill is a file: `executiveagent/skills/<name>/SKILL.md` with
`name` + `description` frontmatter, complete discipline, no stub
language, and only real Worker tools/routes named — inventing a
tool, endpoint, or permission is a defect. Then register it:

1. New migration inserting the `public.executive_skills` row (slug,
   title, version, description, repo path as `storage_key`, filing
   department + capability flag in `config`, `enabled` true,
   `on conflict (slug) do update`) and merging the capability flag
   into the holding agent's row, failing loudly if the agent row is
   absent. Manifest entry in all three copies.
2. A row in the skills index (`executiveagent/skills/README.md`) —
   note the browser skill's registration/label is an open owner
   decision; do not change its status claim without that decision.
3. If the skill needs a Worker tool or gate: implement in
   `cloudflare/executive-agent-research.mjs`, copy byte-for-byte to
   `executiveagent/src/research-worker.mjs`, cover in `tests/`.

An agent that holds no skill skips this step **with the reason
recorded** (e.g. specialists route through REACH/LINK/PULSE) — a
silent skip reads as an omission later.

### 8. Console entry

No console code change is needed for a new agent: the Agents section
lists every registry row ordered by `sort_order`, then name, and the
chat picker lists every agent with a `system_prompt` (`is_active =
false` shows as chat off). Verify in the live console that the row
appears with the intended purpose, category, status, and model, and
that the chat entry is present exactly if chat was configured in
step 2. Console presentation choices (front-door pinning, picker
grouping) are separate work — a registry row must never be edited
just to change how the picker looks.

### 9. Tests

- Full suite green from the repo root: `npm ci && npm test`
  (184 tests at last verification, 2026-12-13; the count only grows).
  `npm test` inside `executiveagent/` delegates to the same suite.
- New migration: rehearsed by the PGlite harness via the manifest
  (`tests/migrations.test.mjs`); a migration not in all three
  manifest copies is drift and fails review.
- New skill: `tests/skills.test.mjs` (frontmatter, no stubs, real
  tools only, index + registry migration present).
- Worker change: both copies byte-identical (`md5sum` check in
  `cloudflare/README.md`) and covered against both copies in tests.
- Docs pages under `docs/`: `tests/docs-links.test.mjs` (links
  resolve, page reachable, title + viewport present).

### 10. Live verification, then transfer-copy deletion

Merged is not done; deployed is not done. Verify in role, live:

1. `GET /health` returns 200 and its `build` equals the deployed
   commit SHA (the marker is injected at deploy time, never
   hand-edited in source).
2. The agent's own key authenticates: MCP `initialize` + `tools/list`
   returns its tool set; an unknown key gets 401; a non-granted gated
   tool gets 403.
3. The agent does its real job once: a filing agent files one real
   knowledge entry (`file_knowledge` / `POST /v1/agent/knowledge`)
   and the response reports `audit_stored: true` with
   `submission_count` bumped; a chat agent answers one harmless ping
   in the console under the owner's sign-in (chat is owner-JWT only
   by design — an agent key cannot chat, and that is not a defect).
4. The console shows the agent and, where filed, its entry.
5. Record activation: an audit row and/or a knowledge entry naming
   the agent, date, and key **hint** — never the key.

Only after the vaulted key is proven through its connector
(step 5's check run against the vault copy, not the transfer file)
delete the transfer file and any hashes file, and verify the
deletion. If vaulting is still pending, the agent is **blocked, not
done**: state the blocker and owner, and leave the transfer file
exactly where it is.

### Rotation and revocation

- Rotate: mint (step 3) → vault the new key (step 4) → flip the hash
  (step 5; the old key stops working at the flip) → prove via
  connector → delete the transfer copy (step 10). This is the flow
  LINK / PULSE / REACH / Executive Agent went through on 2026-12-01.
- Pause: `status = 'paused'` (filing routes refuse with 403).
  Revoke: `status = 'revoked'` and/or clear `api_key_hash`. History
  is never deleted.

## Dry-run validation — STORY (2026-12-13)

The checklist was dry-run against STORY, the most recently completed
specialist creation (Story and Content; registered and minted
2026-12-01, hash set and key verified 2026-12-13). Every step maps
to a real event in STORY's creation; no step was missing, and the
checklist correctly surfaces STORY's two still-open items instead of
letting them read as done:

| Step | STORY evidence | State |
|---|---|---|
| 1. Registry row | No row existed before 2026-12-01 (STORY was only a role in the IFund training directory); row created that day, filing-only | Done |
| 2. Identity/model | Story and Content identity; one of the 11 chat-configured agents | Done (chat itself unverified — step 10) |
| 3. Key mint | Minted 2026-12-01, 48-byte entropy, bare-key transfer file (mode 0600) | Done |
| 4. Vault | Connector doc/client and capture card issued 2026-12-01; key not yet vaulted | **Open — owner action** |
| 5. Hash flip + prove | Hash NULL until 2026-12-13, then set; key verified live against the Worker MCP endpoint | Done |
| 6. Capability flags | `knowledge_entry` + `research_submission` only; no browser flags by design (routes via REACH/LINK/PULSE) | Done |
| 7. Skill file | STORY holds no ExecutiveAgent skill — skipped with reason recorded here and in the browser skill | N/A, reason recorded |
| 8. Console entry | Registry row listed in the console Agents section | Done |
| 9. Tests | Suite green at 184/184 on current main (2026-12-13) | Done |
| 10. Live verify + deletion | MCP key verification done; console chat ping still needs owner sign-in; transfer file retained because step 4 is open | **Open — blocked on owner** |

Conclusion: the runbook covers STORY's creation with no missing
step. STORY itself is not "done" under the definition above until
vaulting, transfer-copy deletion, and the chat ping complete — which
is exactly what the checklist is for.
