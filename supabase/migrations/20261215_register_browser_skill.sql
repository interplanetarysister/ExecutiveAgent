-- Register the browser skill in the skills registry (step 25).
-- Project: bimmfmydbmooarobilsq (ExecutiveAgent only, never the iFund
-- database). Applied live 2026-12-15 on the owner's explicit decision
-- (plan Q6: "register browser skill"); this file records that change
-- so a fresh rebuild reproduces live state. Idempotent: safe to
-- re-apply.
--
-- Background: the five knowledge skills were registered by step 21
-- (20261201_register_executive_agent_skills.sql), which deliberately
-- excluded browser because its tools and capability flags
-- (browser_direct, browser_request) are enforced by the Worker and
-- predate this registry. The owner has now decided to register it as
-- the sixth row so the registry matches skills/README.md ("Live"
-- means registered + flagged) and the live capability.
--
-- What it registers: one row in public.executive_skills — slug
-- browser, repo path as storage_key, enabled true. Config records
-- both capability flags, the five Worker browser tools, and the
-- hard 480 browser-seconds/UTC-day account-wide cap enforced in the
-- Worker. It has no filing department: browser is a tool skill, not
-- a knowledge skill, and files nothing itself.
--
-- What it flags: the Michelle Rogers — Executive Agent row in
-- executive.agents gains browser_direct + browser_request (merged
-- with ||; already present live, so this is a no-op there and a
-- repair on a fresh rebuild). Unlike the knowledge-skill flags,
-- these two ARE server-enforced gates (403 without them). No
-- endpoint, tool, or permission is invented here, and no key
-- material is touched.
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
  ('browser', 'Browser', '1.0.0',
   'Use a real browser to read public pages and to ask the owner to run full-browser work, so an agent can verify sources, check live pages, and complete tasks that need a browser — the way Muse uses one.',
   'executiveagent/skills/browser/SKILL.md',
   '{"capability_flags": ["browser_direct", "browser_request"], "browser_tools": ["browser_read", "browser_screenshot", "request_browser", "browser_task_status", "complete_browser_task"], "daily_browser_seconds_cap": 480}'::jsonb,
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
     '{"browser_direct": true, "browser_request": true}'::jsonb
 where name = 'Michelle Rogers — Executive Agent'
   and host = 'cloudflare';

insert into executive.audit_log (actor, action, target, target_type, target_id, result, detail)
values ('executive-agent-muse', 'register_skill', 'supabase:bimmfmydbmooarobilsq/public.executive_skills', 'database', 'bimmfmydbmooarobilsq', 'ok',
        jsonb_build_object('migration', '20261215_register_browser_skill',
                           'decision', 'Q6 register browser skill (owner, 2026-12-15)',
                           'skills', jsonb_build_array('browser'),
                           'agent', 'Michelle Rogers — Executive Agent',
                           'capability_flags', jsonb_build_array('browser_direct', 'browser_request'),
                           'api_key_material', 'untouched'));

commit;
