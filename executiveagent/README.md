# Michelle Rogers Executive Agent

A locally‑hosted AI executive designed to act as a stand‑in for the user in business strategy, fundraising, and relationship management.

## Features (planned / stubbed)
- Persistent state stored in Supabase (contacts, curriculum, funding pipeline).
- Knowledge‑base built from the **Michelle Rogers Executive Intelligence Manual** (30 departments).
- Integrated Gmail / Google Calendar / Drive adapters (OAuth required).
- Voice interaction hooks (speech‑to‑text, text‑to‑speech).
- Business‑focused skills: law, economics, psychology, investing, social engineering, management.
- Command‑center UI (React + Vite) for dashboard and task management.

The repository will host both source code and research artifacts.

## Tests

The real test suite lives in the repository-root `tests/` directory and runs on
Node's built-in runner against a real PostgreSQL engine (PGlite):

```sh
npm ci                 # at the repository root
npm test               # 146 tests: workers, migrations/RLS, skills, agent knowledge
```

`npm test` inside `executiveagent/` delegates to that same suite, so there is only
one place to add a test. The old `executiveagent/tests/run.js` was removed: it
targeted `public.agent_state` from the never-applied `20231123_init.sql`
migration and threw `supabaseUrl is required` on every run.
