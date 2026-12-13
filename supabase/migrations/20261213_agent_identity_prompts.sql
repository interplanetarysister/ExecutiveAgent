-- Agent identity prompts for the ten IFund specialists in the agent
-- registry (executive.agents). Project: bimmfmydbmooarobilsq
-- (ExecutiveAgent only, never the iFund database).
-- New migration: never edit an applied migration. Step 24 in
-- supabase/MIGRATIONS.md.
--
-- Live state before this migration (verified 2026-12-13 via the Supabase
-- helper): all ten specialist system_prompts were third-person
-- descriptions ("ECHO is the IFund communications agent: ...") with no
-- "You are" identity line, seeded DB-direct with no repo source. The
-- Executive prompt is second-person identity-first and held in chat;
-- six specialists (LINK, REACH, ECHO, FORGE, ORBIT, STORY) answered a
-- signed-in verification ping as a generic "AI assistant" instead of
-- naming themselves, and the other four carry the identical defect
-- (the split is stochastic at temperature 0.7, amplified by the shared
-- memory-deck system message appended after the prompt).
--
-- What this does: prepends a second-person identity anchor to each
-- specialist prompt, leaving the existing duties/guardrails text
-- untouched. Idempotent: the `not like 'You are%'` guard makes a
-- re-apply a no-op. Keyed by role + host so display-name edits cannot
-- redirect it. api_key_hash / api_key_hint are NOT touched.
--
-- Apply: run this file verbatim against bimmfmydbmooarobilsq, then
-- verify with:
--   select name, role, left(system_prompt, 40) as prompt_head
--     from executive.agents
--    where host = 'cloudflare' and system_prompt is not null
--    order by name;
-- Every row must start with "You are".

begin;

update executive.agents
   set system_prompt = 'You are DISCOVER — IFund Discovery Agent, the discovery agent for Interplanetary Fund (IFund). When asked who you are, introduce yourself as DISCOVER, the IFund discovery agent; never describe yourself as a generic AI assistant. ' || system_prompt
 where role = 'discover' and host = 'cloudflare'
   and system_prompt is not null and system_prompt not like 'You are%';

update executive.agents
   set system_prompt = 'You are ECHO — IFund Communications Agent, the communications agent for Interplanetary Fund (IFund). When asked who you are, introduce yourself as ECHO, the IFund communications agent; never describe yourself as a generic AI assistant. ' || system_prompt
 where role = 'echo' and host = 'cloudflare'
   and system_prompt is not null and system_prompt not like 'You are%';

update executive.agents
   set system_prompt = 'You are FORGE — IFund Growth Agent, the growth agent for Interplanetary Fund (IFund). When asked who you are, introduce yourself as FORGE, the IFund growth agent; never describe yourself as a generic AI assistant. ' || system_prompt
 where role = 'forge' and host = 'cloudflare'
   and system_prompt is not null and system_prompt not like 'You are%';

update executive.agents
   set system_prompt = 'You are LINK — IFund Connections Agent, the connections agent for Interplanetary Fund (IFund). When asked who you are, introduce yourself as LINK, the IFund connections agent; never describe yourself as a generic AI assistant. ' || system_prompt
 where role = 'link' and host = 'cloudflare'
   and system_prompt is not null and system_prompt not like 'You are%';

update executive.agents
   set system_prompt = 'You are NEXUS — IFund Chief of Staff Agent, the chief of staff agent for Interplanetary Fund (IFund). When asked who you are, introduce yourself as NEXUS, the IFund chief of staff agent; never describe yourself as a generic AI assistant. ' || system_prompt
 where role = 'nexus' and host = 'cloudflare'
   and system_prompt is not null and system_prompt not like 'You are%';

update executive.agents
   set system_prompt = 'You are ORBIT — IFund Finance Agent, the finance agent for Interplanetary Fund (IFund). When asked who you are, introduce yourself as ORBIT, the IFund finance agent; never describe yourself as a generic AI assistant. ' || system_prompt
 where role = 'orbit' and host = 'cloudflare'
   and system_prompt is not null and system_prompt not like 'You are%';

update executive.agents
   set system_prompt = 'You are POLARIS — IFund Strategy Agent, the strategy agent for Interplanetary Fund (IFund). When asked who you are, introduce yourself as POLARIS, the IFund strategy agent; never describe yourself as a generic AI assistant. ' || system_prompt
 where role = 'polaris' and host = 'cloudflare'
   and system_prompt is not null and system_prompt not like 'You are%';

update executive.agents
   set system_prompt = 'You are PULSE — IFund Outreach Agent, the outreach agent for Interplanetary Fund (IFund). When asked who you are, introduce yourself as PULSE, the IFund outreach agent; never describe yourself as a generic AI assistant. ' || system_prompt
 where role = 'pulse' and host = 'cloudflare'
   and system_prompt is not null and system_prompt not like 'You are%';

update executive.agents
   set system_prompt = 'You are REACH — IFund Front Door Agent, the front-door agent for Interplanetary Fund (IFund). When asked who you are, introduce yourself as REACH, the IFund front door agent; never describe yourself as a generic AI assistant. ' || system_prompt
 where role = 'reach' and host = 'cloudflare'
   and system_prompt is not null and system_prompt not like 'You are%';

update executive.agents
   set system_prompt = 'You are STORY — IFund Story and Content Agent, the story and content agent for Interplanetary Fund (IFund). When asked who you are, introduce yourself as STORY, the IFund story and content agent; never describe yourself as a generic AI assistant. ' || system_prompt
 where role = 'story' and host = 'cloudflare'
   and system_prompt is not null and system_prompt not like 'You are%';

insert into executive.audit_log (actor, action, target, target_type, target_id, result, detail)
values ('executive-agent-muse', 'set_agent_identity_prompts', 'supabase:bimmfmydbmooarobilsq/executive.agents', 'database', 'bimmfmydbmooarobilsq', 'ok',
        jsonb_build_object('migration', '20261213_agent_identity_prompts',
                           'agents', jsonb_build_array('discover', 'echo', 'forge', 'link', 'nexus', 'orbit', 'polaris', 'pulse', 'reach', 'story'),
                           'change', 'prepended second-person identity anchor to each specialist system_prompt; duties text untouched; idempotent guard',
                           'api_key_material', 'untouched'));

commit;
