# Michelle Rogers Executive Agent

A hosted AI executive agent — research, knowledge filing, browser
work, and a shared memory deck — running on Cloudflare Workers AI and
Supabase. Hosted-only: no part of the agent depends on self-hosting.

## What is live

- **Worker** `executive-agent-research` on the executive Cloudflare
  account: REST routes and an MCP endpoint (`docs/MCP_ENDPOINT.md`).
  Canonical source is `../cloudflare/executive-agent-research.mjs`;
  `src/research-worker.mjs` is the byte-identical copy wrangler ships
  (see `../cloudflare/README.md` for the sync rule).
- **Registry** `executive.agents` in Supabase project
  `bimmfmydbmooarobilsq`: the Executive Agent plus LINK, PULSE, REACH,
  and the seven specialists, each with its own key (hash + hint only
  in the database).
- **Skills** in `skills/`: browser (Worker-enforced tool skill) and
  five knowledge skills — business law, economics, investing,
  psychology, social engineering.
- **Standing briefs** in `docs/`: knowledge entry
  (`AGENT_KNOWLEDGE_ENTRY.md`), continuous learning
  (`CONTINUOUS_LEARNING_AND_GROWTH.md`), grant playbook, relationship
  retention, and the Interplanetary Fund master brief.
- **Console** in `../docs/` (GitHub Pages): registry, agent chat,
  knowledge, memory deck, funding, and the rest of the office.

Schema history and rebuild order live in `../supabase/MIGRATIONS.md`
(the manifest of record; new migrations go in `../supabase/migrations/`).

## Tests

The real test suite lives in the repository-root `tests/` directory and runs on
Node's built-in runner against a real PostgreSQL engine (PGlite):

```sh
npm ci                 # at the repository root
npm test               # 184 tests: workers, migrations/RLS, skills, agent knowledge
```

`npm test` inside `executiveagent/` delegates to that same suite, so there is only
one place to add a test. The old `executiveagent/tests/run.js` was removed: it
targeted `public.agent_state` from the never-applied `20231123_init.sql`
migration and threw `supabaseUrl is required` on every run.
