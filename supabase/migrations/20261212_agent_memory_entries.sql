-- Agent memory entries: the shared memory deck behind
-- docs/agent-memory-deck.html and the agent memory tools
-- (add_memory_entry / list_memory_entries / search_memory_entries).
-- Project: bimmfmydbmooarobilsq (ExecutiveAgent only, never the iFund
-- database). Applied live 2026-12-12 with the owner's explicit
-- go-ahead; verified after apply (table present, RLS on, 5 policies,
-- anon has no select, capabilities.memory=true on the Executive
-- Agent row).
--
-- Why a new table: executive.knowledge carries department/topic/
-- verification semantics and broader member RLS; memory entries are
-- owner-and-agent facts (fact/number/decision/person/quote/idea) that
-- only an active owner/admin may read or change from the deck, and
-- that a memory-capable agent may add to and recall through the
-- Worker (service role). Exactly one author per row: the owner via
-- the deck (created_by + created_via='owner_deck') or an agent via
-- MCP/REST (created_by_agent_id + created_via='agent_mcp').
--
-- What it flags: the Michelle Rogers — Executive Agent row in
-- executive.agents gains capabilities.memory = true (merged with ||,
-- so existing flags survive). Unlike the step-21 skill flags this one
-- IS a server-enforced gate: the Worker refuses the memory routes and
-- tools unless capabilities.memory === true. No key material is
-- touched. The DO block fails the migration rather than silently
-- flagging nobody if the agent row is absent (step-21 pattern).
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

create table executive.agent_memory_entries (
  id uuid primary key default gen_random_uuid(),
  kind text not null
    check (kind in ('fact', 'number', 'decision', 'person', 'quote', 'idea')),
  title text not null check (char_length(title) between 1 and 300),
  detail text not null default '' check (char_length(detail) <= 5000),
  source text check (source is null or char_length(source) <= 300),
  created_by uuid references auth.users(id),
  created_by_agent_id uuid references executive.agents(id),
  created_via text not null check (created_via in ('owner_deck', 'agent_mcp')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (num_nonnulls(created_by, created_by_agent_id) = 1)
);
create index agent_memory_entries_created_idx
  on executive.agent_memory_entries (created_at desc);
create index agent_memory_entries_kind_created_idx
  on executive.agent_memory_entries (kind, created_at desc);

comment on table executive.agent_memory_entries is
  'Shared agent memory deck: facts, numbers, decisions, people, quotes and ideas the owner keeps in docs/agent-memory-deck.html and a memory-capable agent adds to / recalls via the Worker memory tools. Owner/admin (manage) only for member access; agents write through the service role.';

-- RLS: manage-only for members. New tables otherwise get grants only
-- for postgres, so grant explicitly (steps 19-20 lesson). No anon.
alter table executive.agent_memory_entries enable row level security;
revoke all on executive.agent_memory_entries from anon;
grant select, insert, update, delete
  on executive.agent_memory_entries to authenticated, service_role;

create policy agent_memory_entries_select
  on executive.agent_memory_entries for select to authenticated
  using ((select public.executive_can('manage')));
-- Deck inserts are the owner's own rows only: an authenticated caller
-- cannot forge an agent-authored entry or file under another user.
create policy agent_memory_entries_insert
  on executive.agent_memory_entries for insert to authenticated
  with check ((select public.executive_can('manage'))
              and created_by = (select auth.uid())
              and created_by_agent_id is null
              and created_via = 'owner_deck');
create policy agent_memory_entries_update
  on executive.agent_memory_entries for update to authenticated
  using ((select public.executive_can('manage')))
  with check ((select public.executive_can('manage')));
create policy agent_memory_entries_delete
  on executive.agent_memory_entries for delete to authenticated
  using ((select public.executive_can('manage')));
create policy agent_memory_entries_service_all
  on executive.agent_memory_entries for all to service_role
  using (true) with check (true);

update executive.agents
   set capabilities = capabilities || '{"memory": true}'::jsonb
 where name = 'Michelle Rogers — Executive Agent'
   and host = 'cloudflare';

insert into executive.audit_log (actor, action, target, target_type, target_id, result, detail)
values ('executive-agent-muse', 'create_agent_memory_entries', 'supabase:bimmfmydbmooarobilsq/executive.agent_memory_entries', 'database', 'bimmfmydbmooarobilsq', 'ok',
        jsonb_build_object('migration', '20261212_agent_memory_entries',
                           'table', 'executive.agent_memory_entries',
                           'agent', 'Michelle Rogers — Executive Agent',
                           'capability_flags', jsonb_build_array('memory'),
                           'api_key_material', 'untouched'));

commit;
