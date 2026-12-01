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

- **Agent key** (a registered agent's API key, `Authorization: Bearer <key>`):
  filing tools only.
  - `file_knowledge` — file one researched finding into the executive
    knowledge base (same contract as `POST /v1/agent/knowledge`). Claim
    `source-checked` only for a source actually opened and read; anything
    else is filed unverified.
  - `submit_research` — submit a research entry with sources for
    verification (same contract as `POST /v1/agent/research`).
- **Owner JWT** (the owner's Supabase session token, `Authorization:
  Bearer <jwt>`; the owner must have an active `owner`/`admin` membership):
  - `agent_chat` — chat with a registered agent using its registry chat
    configuration (`POST /v1/chat`).
  - `verify_entry` — verify a research entry and record the verdict
    (`POST /v1/verify`).
  - `judge_submission` — judge a submission against its category criteria
    (`POST /v1/judge`). Never changes a criterion definition.
  - `list_knowledge` — list knowledge entries, newest first (optional
    `department`, `topic`, `limit` up to 100).
  - `list_documents` — list the owner's stored R2 documents (optional
    `prefix`).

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
`tools/call list_knowledge` returned the three newest entries.
