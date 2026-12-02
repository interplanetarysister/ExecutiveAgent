-- Register the five Executive Agent knowledge skills in the skills
-- registry and flag them on the Michelle Rogers agent row.
-- Project: bimmfmydbmooarobilsq (ExecutiveAgent only, never the iFund
-- database). Source-only: NOT applied to the live project. Apply only
-- with the owner's explicit go-ahead; the SKILL.md files themselves
-- are loadable from the repository regardless — this migration only
-- registers them in the database and records the capability flags.
--
-- What it registers (one row each in public.executive_skills):
--   business-law, economics, investing, psychology,
--   social-engineering — each with its repo path as storage_key, its
--   filing department in config, and enabled true. The browser skill
--   is NOT registered here: its tools and capability flags
--   (browser_direct, browser_request) are enforced by the Worker and
--   predate this registry; registering it is a separate decision.
--
-- What it flags: the Michelle Rogers — Executive Agent row in
-- executive.agents gains capability flags business_law, economics,
-- investing, psychology, social_engineering (merged with ||, so the
-- existing knowledge_entry / research_submission flags survive).
-- These flags are registry records, not server-enforced gates: the
-- Worker does not check them and no route depends on them. The
-- discipline lives in each SKILL.md. No endpoint, tool, or permission
-- is invented here, and no key material is touched.
--
-- Prerequisites: the foundation migration (step 2, for
-- public.executive_skills) and the registration migration (step 15,
-- for the agent row). The DO block below fails the migration rather
-- than silently flagging nobody if the agent row is absent.

begin;

do $$
begin
  if not exists (
    select 1 from executive.agents
     where name = 'Michelle Rogers — Executive Agent'
       and host = 'cloudflare'
  ) then
    raise exception 'Michelle Rogers — Executive Agent row not found: apply 20261128_register_michelle_rogers_agent.sql first';
  end if;
end $$;

insert into public.executive_skills
  (slug, title, version, description, storage_key, config, enabled)
values
  ('business-law', 'Business Law', '1.0.0',
   'Research business law for a startup and fundraiser — entity, contracts, fundraising compliance, and regulations — and file what is found as general information, never as legal advice.',
   'executiveagent/skills/business-law/SKILL.md',
   '{"department": "law", "capability_flag": "business_law", "filing_tools": ["file_knowledge", "submit_research"], "browser_tools": ["browser_read", "browser_screenshot", "request_browser", "browser_task_status"]}'::jsonb,
   true),
  ('economics', 'Economics', '1.0.0',
   'Research economics for a startup — market sizing, unit economics, pricing, and valuation benchmarks — and file models whose inputs, method, and date are all stated.',
   'executiveagent/skills/economics/SKILL.md',
   '{"department": "finance", "capability_flag": "economics", "filing_tools": ["file_knowledge", "submit_research"], "browser_tools": ["browser_read", "browser_screenshot", "request_browser", "browser_task_status"]}'::jsonb,
   true),
  ('investing', 'Investing', '1.0.0',
   'Research early-stage investing for a startup — metrics, valuation, term sheets, and dilution — and file analyses that are general education, never investment advice.',
   'executiveagent/skills/investing/SKILL.md',
   '{"department": "finance", "capability_flag": "investing", "filing_tools": ["file_knowledge", "submit_research"], "browser_tools": ["browser_read", "browser_screenshot", "request_browser", "browser_task_status"]}'::jsonb,
   true),
  ('psychology', 'Psychology', '1.0.0',
   'Use psychological principles for leadership, negotiation, and decision-making — as general guidance grounded in published sources, never as diagnosis of any person.',
   'executiveagent/skills/psychology/SKILL.md',
   '{"department": "psychology", "capability_flag": "psychology", "filing_tools": ["file_knowledge", "submit_research"], "browser_tools": ["browser_read", "browser_screenshot", "request_browser", "browser_task_status"]}'::jsonb,
   true),
  ('social-engineering', 'Social Engineering (Ethical Stakeholder Engagement)', '1.0.0',
   'Build trust and rapport with stakeholders openly and ethically — transparent persuasion and defensive awareness only; no deception, pretexting, or impersonation, ever.',
   'executiveagent/skills/social-engineering/SKILL.md',
   '{"department": "communications", "capability_flag": "social_engineering", "filing_tools": ["file_knowledge", "submit_research"], "browser_tools": ["browser_read", "browser_screenshot", "request_browser", "browser_task_status"]}'::jsonb,
   true)
on conflict (slug) do update set
  title = excluded.title,
  version = excluded.version,
  description = excluded.description,
  storage_key = excluded.storage_key,
  config = excluded.config,
  enabled = excluded.enabled,
  updated_at = now();

update executive.agents
   set capabilities = capabilities ||
     '{"business_law": true, "economics": true, "investing": true, "psychology": true, "social_engineering": true}'::jsonb
 where name = 'Michelle Rogers — Executive Agent'
   and host = 'cloudflare';

insert into executive.audit_log (actor, action, target, target_type, target_id, result, detail)
values ('executive-agent-muse', 'register_skills', 'supabase:bimmfmydbmooarobilsq/public.executive_skills', 'database', 'bimmfmydbmooarobilsq', 'ok',
        jsonb_build_object('migration', '20261201_register_executive_agent_skills',
                           'skills', jsonb_build_array('business-law', 'economics', 'investing', 'psychology', 'social-engineering'),
                           'agent', 'Michelle Rogers — Executive Agent',
                           'capability_flags', jsonb_build_array('business_law', 'economics', 'investing', 'psychology', 'social_engineering'),
                           'api_key_material', 'untouched'));

commit;
