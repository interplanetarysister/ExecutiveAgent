# Executive Agent MCP endpoint

Live endpoint: `https://executive-agent-research.michelle-rogers-executive.workers.dev/mcp`

Model Context Protocol server (Streamable HTTP transport, protocol version
`2025-03-26`, plain JSON responses). No SSE stream is offered; `GET /mcp`
returns 405. `initialize` and `ping` need no auth. `tools/list` and
`tools/call` require a Bearer token. The endpoint is served by the same
Worker as the REST routes (`cloudflare/executive-agent-research.mjs` and
`executiveagent/src/research-worker.mjs`, which must stay byte-identical),
and every tool call reuses the existing REST handler, so MCP and REST can
never drift apart.

## Auth — two modes, two tool sets

`tools/list` is capability-filtered for agent keys (release
2026.12.17-1): an agent only sees tools its capability flags allow
(`browser_task_status` is ungated and always listed). Since migration
step 29 every active agent holds the baseline write set
(`knowledge_entry`, `research_submission`, `browser_direct`,
`browser_request`, `memory`, `application_submissions`) — no agent is
read-only.

- **Agent key** (a registered agent's API key, `Authorization: Bearer <key>`):
  filing, browser, and memory tools.
  - `file_knowledge` — file one researched finding into the executive
    knowledge base (same contract as `POST /v1/agent/knowledge`;
    `knowledge_entry` capability). Claim `source-checked` only for a
    source actually opened and read; anything else is filed
    unverified. Optional `idempotency_key`: a retry with the same key
    resumes/replays instead of duplicating the finding.
  - `submit_research` — submit a research entry with sources for
    verification (same contract as `POST /v1/agent/research`;
    `research_submission` capability; `owner_id` is derived
    server-side from the active owner membership, never taken from
    the payload). Optional `idempotency_key` as above.
  - `browser_read` — open a public page in a real browser and read it as
    Markdown (direct Browser Run read; `browser_direct` capability).
    Public pages only: no sign-in, no cookies, no interaction. Counts
    against the shared 480-browser-seconds-per-UTC-day budget,
    reserved atomically in the database before the call and settled
    to actual elapsed seconds after it (migration step 27).
  - `browser_screenshot` — capture a public page as a PNG stored in R2
    (`browser_direct` capability, same daily budget). Returns the R2 key.
  - `request_browser` — ask the owner to run a browser task in a full
    browser: signed-in sessions, clicking, typing, forms, downloads
    (`browser_request` capability). State-changing work is flagged for
    owner approval first.
  - `browser_task_status` — check the status and result of one of the
    agent's own browser tasks (direct or requested).
  - `add_memory_entry` — store one entry in the shared agent memory deck
    (`fact`, `number`, `decision`, `person`, `quote`, or `idea`; same
    contract as `POST /v1/agent/memory`; `memory` capability). Add-only:
    agents never edit or delete entries — the owner manages them in the
    deck. Live since migration step 22
    (`20261212_agent_memory_entries.sql`) was applied 2026-12-12 and
    the Worker redeployed; verified in the MCP tool listing
    2026-12-13.
  - `list_memory_entries` — list memory deck entries, newest first
    (optional `kind`, `limit` 1–100, default 50; `memory` capability).
  - `search_memory_entries` — substring search across entry
    title/detail/source, newest first (optional `kind`, `limit`;
    `memory` capability).
  - `record_application_submission` — record/update (upsert by
    `slug`) one grant/program application in
    `executive.application_submissions`: program, deadline, fee,
    status, submitted date, confirmation, full packet content,
    video/link, outcome, source (same contract as
    `POST /v1/agent/application-submissions`;
    `application_submissions` capability). Recording never submits
    or pays externally; unknown confirmations/dates stay null.
    Migration step 26 (`20261215_application_submissions.sql`)
    applied live 2026-12-15; tools live once the Worker redeploys.
  - `list_application_submissions` — list recorded applications,
    earliest deadline first (optional `status`, `limit` 1–100,
    `include_packet`; `application_submissions` capability).
  - `search_application_submissions` — substring search across
    slug/program/funder/confirmation/packet/outcome/next
    action/source (optional `status`, `limit`, `include_packet`).
- **Owner JWT** (the owner's Supabase session token, `Authorization:
  Bearer <jwt>`; the owner must have an active `owner`/`admin` membership):
  - `agent_chat` — chat with a registered agent using its registry chat
    configuration (`POST /v1/chat`). Recent memory deck entries are
    included as system context when available.
  - `verify_entry` — verify a research entry and record the verdict
    (`POST /v1/verify`). The deterministic heuristic fallback (AI
    binding absent/unusable) is capped at trust 74 — metadata alone
    can reach `provisional`, never `certified`.
  - `judge_submission` — judge a submission against its category criteria
    (`POST /v1/judge`). Never changes a criterion definition.
  - `list_knowledge` — list knowledge entries, newest first (optional
    `department`, `topic`, `limit` up to 100).
  - `list_documents` — list the owner's stored R2 documents (optional
    `prefix`).
  - `complete_browser_task` — complete a requested browser task with its
    result (`POST /v1/browser-tasks/complete`). Only requested tasks can
    be completed this way; direct tasks are completed by the Worker.

`tools/list` returns only the tools the caller's auth mode can use.

## Example (agent key)

```bash
curl https://executive-agent-research.michelle-rogers-executive.workers.dev/mcp \
  -H 'content-type: application/json' \
  -H 'accept: application/json, text/event-stream' \
  -H "authorization: Bearer <agent key>" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call",
       "params":{"name":"file_knowledge",
       "arguments":{"department":"technology","topic":"mcp-endpoint",
       "title":"MCP endpoint live at /mcp",
       "summary":"...","verification":"unverified"}}}'
```

## Verified live 2026-11-30

`initialize` returns 200 with protocol `2025-03-26` and server info
`executive-agent-research 1.0.0`; `tools/list` without auth returns 401;
with the agent key it returns the two filing tools; `tools/call
file_knowledge` filed a real knowledge entry (submission_count 6,
`audit_stored: true`); unknown tool returns JSON-RPC `-32602`; `GET`
returns 405. Owner-side tools verified live 2026-11-30 21:34 PST with an
owner JWT: `tools/list` returned all five owner tools (`agent_chat`,
`verify_entry`, `judge_submission`, `list_knowledge`, `list_documents`);
`tools/call agent_chat` replied "Hello, I'm Michelle Rogers, Executive
Agent for Interplanetary Fund." (model `@cf/meta/llama-3.1-8b-fast-v2`);
`tools/call list_knowledge` returned the three newest entries. The
browser tools were verified live 2026-12-01 with a `browser_read` /
`browser_screenshot` / `request_browser` round trip (see
`supabase/MIGRATIONS.md` steps 19–20). The memory tools went live with migration step 22
(applied 2026-12-12) and the Worker redeploy, and were verified in
the agent-key MCP tool listing 2026-12-13; they are also covered
locally by `tests/agent-memory.test.mjs` against both Worker copies.
