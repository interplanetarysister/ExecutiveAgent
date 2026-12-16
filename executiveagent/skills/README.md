# Executive Agent Skills — Index

Skills in this directory are Claude-format agent skills: one directory
per skill, one `SKILL.md` per directory, with `name` and `description`
frontmatter. A skill file **is** the skill — there is no separate loader
or registry code in this repository. An agent loads a skill by reading
its `SKILL.md` when the work matches its description, and follows the
discipline in it. The Worker never imports these files.

## The six skills

| Skill | File | Status | Capability flag (`executive.agents.capabilities`) |
|---|---|---|---|
| browser | `browser/SKILL.md` | Live | `browser_direct`, `browser_request` (enforced server-side by the Worker: 403 without the flag) |
| business-law | `business-law/SKILL.md` | Live | `business_law` |
| economics | `economics/SKILL.md` | Live | `economics` |
| investing | `investing/SKILL.md` | Live | `investing` |
| psychology | `psychology/SKILL.md` | Live | `psychology` |
| social-engineering | `social-engineering/SKILL.md` | Live | `social_engineering` |

"Live" means: the `SKILL.md` is complete (no stub/placeholder), the
skill is registered in `public.executive_skills` (the five knowledge
skills via `supabase/migrations/20261201_register_executive_agent_skills.sql`,
browser via `supabase/migrations/20261215_register_browser_skill.sql`;
both applied live, registry verified at six enabled rows 2026-12-15),
and the holding agent's registry row carries its capability flag.

## How the two kinds of skill differ

- **browser** is a *tool* skill: its tools (`browser_read`,
  `browser_screenshot`, `request_browser`, `browser_task_status`,
  `complete_browser_task`) are implemented in the Worker
  (`cloudflare/executive-agent-research.mjs`, MCP tools and REST
  routes) and gated on the capability flags — an agent without
  `browser_direct` gets 403 from `browser_read` / `browser_screenshot`,
  without `browser_request` gets 403 from `request_browser`.
- **business-law, economics, investing, psychology,
  social-engineering** are *knowledge* skills: they have no Worker
  tools of their own. An agent holding one does its research with the
  browser tools, files findings with `file_knowledge`
  (`POST /v1/agent/knowledge`) and `submit_research`
  (`POST /v1/agent/research`), and is checked by `verify_entry` /
  `judge_submission` under an owner/admin member JWT. Their capability
  flags are registry records, not server-enforced gates — the Worker
  does not check them, and no route depends on them. The discipline
  (what counts as evidence, what is never claimed, what is out of
  scope) lives in the `SKILL.md` itself. Inventing a tool, an endpoint,
  or a permission for one of these skills is a defect, not an
  extension.

## Filing map

Each knowledge skill files under one department (the `department`
field of `POST /v1/agent/knowledge`, per the standing brief in
`executiveagent/docs/AGENT_KNOWLEDGE_ENTRY.md`):

| Skill | Department | Example topics |
|---|---|---|
| business-law | `law` | `entity-formation`, `charitable-solicitation`, `platform-terms` |
| economics | `finance` | `economics-market-sizing`, `economics-unit-economics`, `economics-pricing` |
| investing | `finance` | `investing-metrics`, `investing-valuation`, `investing-term-sheets`, `investing-dilution` |
| psychology | `psychology` | `psychology-decision-making`, `psychology-negotiation`, `psychology-leadership` |
| social-engineering | `communications` | `stakeholder-engagement-trust`, `stakeholder-engagement-outreach`, `stakeholder-engagement-defence` |

## Adding a skill

1. Add `skills/<name>/SKILL.md` with `name` + `description`
   frontmatter, following the browser skill's format. No stubs: if the
   content is not written, the skill does not exist.
2. Register it in `public.executive_skills` and add its capability
   flag to the holding agent's registry row, via a new migration in
   `supabase/migrations/` (see
   `20261201_register_executive_agent_skills.sql` for the shape) and an
   entry in `supabase/MIGRATIONS.md`. Migrations are source-only until
   applied live by the owner; never apply one from this repository
   without that go-ahead.
3. Add a row to the table above and, if the skill needs a Worker tool
   or a server-side gate, implement it in
   `cloudflare/executive-agent-research.mjs`, copy it byte-for-byte to
   `executiveagent/src/research-worker.mjs`, and cover it in `tests/`.
4. Verify: `tests/skills.test.mjs` checks every skill in this
   directory loads (frontmatter, no stub language, only real tools
   named) and that the registry migration rehearses cleanly.

## Agent holding these skills

**Michelle Rogers — Executive Agent** (executive) holds all six. REACH
routes member questions needing a discipline to her; IFund specialists
do not hold these skills directly and route their browser work through
REACH, LINK, and PULSE (see the browser skill). Any other registered
agent gains a skill the same way: add the flag to its registry row and
read the `SKILL.md`.
