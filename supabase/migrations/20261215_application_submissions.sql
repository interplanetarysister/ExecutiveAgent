-- Application submissions: the structured record of every grant /
-- program application on our end (program, deadline, fee, status,
-- submitted date, confirmation, full packet content, video/link,
-- outcome, source), behind the Worker routes
-- POST /v1/agent/application-submissions[/list|/search|/get] and the
-- MCP tools record/list/search_application_submissions.
-- Project: bimmfmydbmooarobilsq (ExecutiveAgent only, never the iFund
-- database). Owner-approved 2026-12-15.
--
-- Why a new table, not agent_memory_entries kind='submission': the
-- memory deck caps detail at 5,000 chars (real packets run 2-13k),
-- its kind check has no 'submission', and it has no structured
-- deadline/fee/status/submitted/confirmation/outcome fields, so
-- "what is due, what was submitted, what is still owed" could not be
-- queried without parsing prose. Why not executive.submissions: that
-- is the Veritas award-judging table (nominee/category), a different
-- domain. Why not public.executive_opportunities: it tracks
-- opportunities being researched (and is empty live); a submission
-- record must also hold the exact packet content and confirmation,
-- which do not belong on an opportunity row.
--
-- Packet content and backfill rows are deliberately NOT in this
-- public repository (they contain the owner's application copy and
-- contact details, like the owner bootstrap): this migration ships
-- schema only, and records are written live through the Worker /
-- service role. RLS is manage-only for members (active owner/admin
-- via public.executive_can('manage')); service_role has full access
-- for the Worker. No anon access.
--
-- What it flags: the Michelle Rogers — Executive Agent row in
-- executive.agents gains capabilities.application_submissions = true
-- (merged with ||). Like capabilities.memory this IS a
-- server-enforced gate: the Worker refuses the routes/tools without
-- it. No key material is touched. The DO block fails the migration
-- rather than silently flagging nobody if the agent row is absent
-- (step-21/22 pattern).
--
-- Prerequisites: the core schema (step 1, for executive.agents and
-- executive.audit_log), the foundation migration (step 2, for
-- public.executive_can()), the audit-log target columns (step 4; the
-- audit insert below names them), and the registration row (step 15).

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

create table executive.application_submissions (
  id uuid primary key default gen_random_uuid(),
  -- Stable human key for upsert/backfill idempotency, e.g.
  -- 'skip-10k-growth-grant-2026'. One row per application attempt.
  slug text not null unique
    check (slug ~ '^[a-z0-9][a-z0-9-]{0,119}$'),
  program text not null check (char_length(program) between 1 and 300),
  funder text check (funder is null or char_length(funder) <= 300),
  program_url text check (program_url is null or char_length(program_url) <= 2000),
  award_amount numeric(14,2) check (award_amount is null or award_amount >= 0),
  currency char(3) not null default 'USD',
  deadline_at timestamptz,
  deadline_note text check (deadline_note is null or char_length(deadline_note) <= 500),
  fee_amount numeric(14,2) check (fee_amount is null or fee_amount >= 0),
  fee_status text not null default 'unknown'
    check (fee_status in ('free', 'waived', 'fee_required_unpaid', 'fee_paid', 'unknown')),
  status text not null default 'prepared'
    check (status in ('prepared', 'partial', 'waiver_requested', 'submitted',
                      'unknown', 'skipped', 'ineligible', 'awarded',
                      'declined', 'closed')),
  -- submitted_on is the honest-precision date; submitted_at is set
  -- only when an actual time is on record. Neither is ever guessed.
  submitted_on date,
  submitted_at timestamptz,
  confirmation text check (confirmation is null or char_length(confirmation) <= 2000),
  -- The full application packet / answer copy as prepared or
  -- submitted. packet_source says which, and where it came from.
  packet_content text not null default ''
    check (char_length(packet_content) <= 120000),
  packet_source text check (packet_source is null or char_length(packet_source) <= 500),
  video_url text check (video_url is null or char_length(video_url) <= 2000),
  link_url text check (link_url is null or char_length(link_url) <= 2000),
  outcome text check (outcome is null or char_length(outcome) <= 2000),
  next_action text check (next_action is null or char_length(next_action) <= 2000),
  source text check (source is null or char_length(source) <= 500),
  created_by_agent_id uuid references executive.agents(id),
  created_via text not null default 'agent_mcp'
    check (created_via in ('agent_mcp', 'owner_console', 'backfill')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index application_submissions_status_deadline_idx
  on executive.application_submissions (status, deadline_at);
create index application_submissions_updated_idx
  on executive.application_submissions (updated_at desc);

comment on table executive.application_submissions is
  'Structured record of every grant/program application: program, deadline, fee, status, submitted date, confirmation, full packet content, video/link, outcome and source. Manage-only (owner/admin) for members; a capability-gated agent records and recalls rows through the Worker (service role). Packet content is private application copy and is never committed to the public repo.';

-- RLS: manage-only for members. New tables otherwise get grants only
-- for postgres, so grant explicitly (steps 19-20 lesson). No anon.
alter table executive.application_submissions enable row level security;
revoke all on executive.application_submissions from anon;
grant select, insert, update, delete
  on executive.application_submissions to authenticated, service_role;

create policy application_submissions_select
  on executive.application_submissions for select to authenticated
  using ((select public.executive_can('manage')));
create policy application_submissions_insert
  on executive.application_submissions for insert to authenticated
  with check ((select public.executive_can('manage'))
              and created_via = 'owner_console'
              and created_by_agent_id is null);
create policy application_submissions_update
  on executive.application_submissions for update to authenticated
  using ((select public.executive_can('manage')))
  with check ((select public.executive_can('manage')));
create policy application_submissions_delete
  on executive.application_submissions for delete to authenticated
  using ((select public.executive_can('manage')));
create policy application_submissions_service_all
  on executive.application_submissions for all to service_role
  using (true) with check (true);

update executive.agents
   set capabilities = capabilities || '{"application_submissions": true}'::jsonb
 where name = 'Michelle Rogers — Executive Agent'
   and host = 'cloudflare';

insert into executive.audit_log (actor, action, target, target_type, target_id, result, detail)
values ('executive-agent-muse', 'create_application_submissions', 'supabase:bimmfmydbmooarobilsq/executive.application_submissions', 'database', 'bimmfmydbmooarobilsq', 'ok',
        jsonb_build_object('migration', '20261215_application_submissions',
                           'table', 'executive.application_submissions',
                           'agent', 'Michelle Rogers — Executive Agent',
                           'capability_flags', jsonb_build_array('application_submissions'),
                           'api_key_material', 'untouched'));

commit;
