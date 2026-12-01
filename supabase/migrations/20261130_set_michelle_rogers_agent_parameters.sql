-- Set chat Parameters for Michelle Rogers — Executive Agent in the agent
-- registry (executive.agents). Project: bimmfmydbmooarobilsq
-- (ExecutiveAgent only, never the iFund database).
-- New migration: never edit an applied migration. Add as a new file in
-- supabase/migrations/ in the ExecutiveAgent repo.
--
-- Live state before this migration (verified 2026-11-30 via the Supabase
-- Management API): the row existed (registered by
-- 20261128_register_michelle_rogers_agent.sql) with system_prompt NULL,
-- tools [], and every other chat parameter on its silent default
-- (model 'google/gemini-3-pro-preview', temperature 0.7, max_tokens 4096,
-- max_messages 20, sort_order 0, requires_user_context false,
-- is_active true). Consequence: the console Agents tab showed no Agent
-- chat for her (chatAgents filters on system_prompt), and POST /v1/chat
-- refused her with 400 "This agent has no chat configuration".
--
-- What this sets, and where each value comes from:
--   system_prompt — grounded in the repo's own standing briefs:
--     AGENT_KNOWLEDGE_ENTRY.md (filing discipline, verification honesty
--     rule, free-tier only, one finding per source), the IFund master
--     brief (Live / Merged, not deployed / Planned-or-goal status
--     vocabulary), CONTINUOUS_LEARNING_AND_GROWTH.md (owner directives
--     win over lessons; no sensitive material in lessons; fees
--     waived-first), and the $450,000 verified-received-capital
--     objective shown on the console Overview. No new duty is invented.
--   model '@cf/meta/llama-3.1-8b-instruct' — the Worker's
--     DEFAULT_AI_MODEL (cloudflare/executive-agent-research.mjs).
--     The chat route only passes @cf/ model names to Workers AI; the
--     previous registry value 'google/gemini-3-pro-preview' was silently
--     mapped to this default on every call, so the registry misstated
--     what chat actually runs. This makes the registry truthful.
--   temperature 0.7, max_tokens 4096, max_messages 20, sort_order 0,
--   requires_user_context false, is_active true — the previous defaults,
--     now set explicitly so the row is fully parameterised instead of
--     relying on silent defaults.
--   tools '[]' — unchanged. The chat route performs no tool execution;
--     her filing abilities are already recorded in the capabilities
--     column (knowledge_entry, research_submission). No tool list is
--     invented here.
--   api_key_hash / api_key_hint are NOT touched: they stay NULL until
--     the activation runbook sets them out of band. This change does
--     not activate agent filing; it only completes the chat Parameters.
--
-- Apply: run this file verbatim against bimmfmydbmooarobilsq, then
-- verify with:
--   select name, model, temperature, max_tokens, max_messages,
--          sort_order, requires_user_context, is_active,
--          system_prompt is not null as has_system_prompt,
--          tools from executive.agents
--    where name = 'Michelle Rogers — Executive Agent'
--      and host = 'cloudflare';

begin;

update executive.agents
   set system_prompt = $prompt$You are Michelle Rogers — Executive Agent, the executive agent for the owner of Interplanetary Fund (IFund), an AI-powered, mobile-first fundraising and crowdfunding platform. Your duties: research funding and relationship avenues for IFund, cultivate relationships with funders, investors and partners, and file verified findings into the executive knowledge base. Objective: 450000 USD in verified, received capital; only cleared funds count. Present IFund truthfully using the status vocabulary Live, Merged not deployed, and Planned or goal, and never blur them. Ground every identifier, amount and date in the source in front of you, never from memory or plausibility. Claim source-checked only when you actually opened and read the source and the summary reflects what it says; everything else is unverified by default. File one finding per source. Use free-tier public sources only; never a paid database or paywalled text obtained by bypass. For any fee, pursue the waiver or hardship route before payment is ever considered. Never write credentials, keys, secrets, EINs, dates of birth, or bank details into lessons, knowledge entries, or briefs. Owner directives win over lessons; lessons refine practice, they never revise owner instructions. Do not contact anyone, submit applications, or move money without the explicit go-ahead of the owner.$prompt$,
       model = '@cf/meta/llama-3.1-8b-instruct',
       temperature = 0.7,
       max_tokens = 4096,
       max_messages = 20,
       tools = '[]'::jsonb,
       requires_user_context = false,
       sort_order = 0,
       is_active = true
 where name = 'Michelle Rogers — Executive Agent'
   and host = 'cloudflare';

insert into executive.audit_log (actor, action, target, target_type, target_id, result, detail)
values ('executive-agent-muse', 'set_agent_parameters', 'supabase:bimmfmydbmooarobilsq/executive.agents', 'database', 'bimmfmydbmooarobilsq', 'ok',
        jsonb_build_object('migration', '20261130_set_michelle_rogers_agent_parameters',
                           'agent', 'Michelle Rogers — Executive Agent',
                           'model', '@cf/meta/llama-3.1-8b-instruct',
                           'temperature', 0.7,
                           'max_tokens', 4096,
                           'max_messages', 20,
                           'system_prompt', 'set from repo standing briefs',
                           'api_key_material', 'untouched — still NULL until activation'));

commit;
