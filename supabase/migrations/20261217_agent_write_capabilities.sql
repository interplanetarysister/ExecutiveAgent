-- Step 29: baseline write capabilities for every agent (2026-12-17).
--
-- Owner directive: no agent is read-only; what an agent writes depends
-- on its role and the user's direction. Before this step only the
-- Executive Agent held the full write set: LINK/PULSE/REACH could browse
-- but not file research, and the seven filing specialists had no
-- browser, memory, or application-submission write path. New agents
-- defaulted to capabilities = '{}' (read-only everywhere).
--
-- Additive and idempotent: capability maps are merge-preserved (existing
-- flags, including topic flags, are never dropped), the column default
-- becomes the baseline write set so a newly registered agent is never
-- read-only, and the executive.capabilities registry is seeded with the
-- baseline rows. Money/publish checkpoints are unchanged: recording an
-- application never submits or pays externally, direct browser reads
-- public pages only, and state-changing browser work still requires
-- owner approval. An explicit false in an agent's map revokes a
-- baseline flag for that agent (enforced in the Worker).
--
-- Live target: the 11 active, keyed cloudflare agents (executive,
-- reach, link, pulse, discover, echo, forge, nexus, orbit, polaris,
-- story). Paused/unkeyed rows (IFund Marketing Research, Base44) are
-- deliberately untouched. On a fresh rebuild only the rows seeded by
-- earlier steps exist; the update matches whatever active cloudflare
-- agents are present and the new default covers future registrations.

begin;

alter table executive.agents
  alter column capabilities set default
    '{"knowledge_entry":true,"research_submission":true,"browser_direct":true,"browser_request":true,"memory":true,"application_submissions":true}'::jsonb;

update executive.agents
   set capabilities = coalesce(capabilities, '{}'::jsonb)
     || '{"knowledge_entry":true,"research_submission":true,"browser_direct":true,"browser_request":true,"memory":true,"application_submissions":true}'::jsonb,
       updated_at = now()
 where host = 'cloudflare'
   and status = 'active'
   and role in ('executive','reach','link','pulse','discover','echo',
                'forge','nexus','orbit','polaris','story');

insert into executive.capabilities (name, category, status, evidence, notes)
values
  ('knowledge_entry', 'tool', 'verified', 'Worker POST /v1/agent/knowledge, MCP file_knowledge', 'Baseline write set, step 29. Explicit false revokes.'),
  ('research_submission', 'tool', 'verified', 'Worker POST /v1/agent/research, MCP submit_research', 'Baseline write set, step 29. Explicit false revokes.'),
  ('browser_direct', 'tool', 'verified', 'Worker browser-read/browser-screenshot, public pages only, shared daily budget', 'Baseline write set, step 29. Explicit false revokes.'),
  ('browser_request', 'tool', 'verified', 'Worker POST /v1/agent/browser-request; state-changing work needs owner approval', 'Baseline write set, step 29. Explicit false revokes.'),
  ('memory', 'tool', 'verified', 'Worker POST /v1/agent/memory (add-only for agents)', 'Baseline write set, step 29. Explicit false revokes.'),
  ('application_submissions', 'tool', 'verified', 'Worker POST /v1/agent/application-submissions; record-only, never submits or pays externally', 'Baseline write set, step 29. Explicit false revokes.')
on conflict (name, category) do update
  set status = excluded.status,
      evidence = excluded.evidence,
      notes = excluded.notes,
      updated_at = now();

insert into executive.audit_log (actor, action, target, target_type, target_id, result, detail)
values ('executive-agent-muse', 'apply_migration',
        'supabase:bimmfmydbmooarobilsq/agent write capabilities step 29',
        'database', 'bimmfmydbmooarobilsq', 'ok',
        jsonb_build_object(
          'migration', '20261217_agent_write_capabilities',
          'baseline', jsonb_build_array('knowledge_entry','research_submission',
            'browser_direct','browser_request','memory','application_submissions'),
          'roles', jsonb_build_array('executive','reach','link','pulse','discover',
            'echo','forge','nexus','orbit','polaris','story'),
          'additive_only', true));

commit;
