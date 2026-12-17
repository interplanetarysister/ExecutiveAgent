-- Remaining-repairs step 27: atomic browser-budget reserve/settle,
-- atomic agent submission counter, and idempotency keys for the
-- partial-write filing paths (research, knowledge, memory).
-- Project: bimmfmydbmooarobilsq (ExecutiveAgent only, never the iFund
-- database). Additive only: new functions, new nullable columns, new
-- partial unique indexes. No existing row is changed or deleted, no
-- credential is touched. Idempotent: safe to re-apply.
--
-- Why:
--   1. The direct-browser budget was read-then-write in the Worker, so
--      two concurrent browser_read/browser_screenshot calls could both
--      pass the pre-check and both write back the same total, losing
--      one call's seconds and overshooting the 480s/day cap.
--      reserve_browser_budget() reserves the pre-check seconds in one
--      atomic INSERT ... ON CONFLICT DO UPDATE ... WHERE statement;
--      settle_browser_budget() then adjusts by (actual - reserved) in
--      one atomic UPDATE. The cap is enforced inside the database.
--   2. agents.submission_count was read-then-write the same way;
--      increment_agent_submissions() bumps it atomically.
--   3. Filing paths write several rows in sequence (entry + sources;
--      source + knowledge + research artifact + audit). A failure or
--      lost response mid-sequence left a partial filing that a retry
--      duplicated. Callers may now pass idempotency_key; the partial
--      unique indexes below make (agent, key) unique per table so a
--      retry resumes/replays the original filing instead of
--      duplicating it. Rows filed without a key are unaffected (NULL
--      keys never conflict).
--
-- Prerequisites: core schema (step 1), browser skill tables (step 19),
-- research vault tables (step 14), memory entries (step 22).
-- Apply BEFORE deploying the Worker release that calls these RPCs /
-- writes these columns. The Worker still falls back to the old
-- read-then-write budget path if the reserve RPC is absent (404), so
-- a Worker-first deploy degrades rather than breaks, but the race
-- stays open until this migration lands.

begin;

-- ---------------------------------------------------------------------
-- 1. Atomic browser-budget reserve / settle.
-- ---------------------------------------------------------------------
create or replace function executive.reserve_browser_budget(
  p_usage_date date,
  p_reserve_seconds integer,
  p_cap_seconds integer
)
returns table (reserved boolean, browser_seconds integer, calls integer)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_seconds integer;
  v_calls integer;
begin
  if p_usage_date is null or p_reserve_seconds is null
     or p_cap_seconds is null or p_reserve_seconds <= 0
     or p_cap_seconds <= 0 then
    raise exception 'reserve_browser_budget: invalid arguments';
  end if;

  if p_reserve_seconds > p_cap_seconds then
    select b.browser_seconds, b.calls into v_seconds, v_calls
      from executive.browser_usage_daily b
     where b.usage_date = p_usage_date;
    return query select false, coalesce(v_seconds, 0), coalesce(v_calls, 0);
    return;
  end if;

  -- One atomic statement: insert today's row, or add the reservation
  -- only while the day stays within the cap. Concurrent reservers
  -- serialize on the primary-key row lock; the WHERE is re-evaluated
  -- against the newest row version, so the cap cannot be overshot by
  -- racing reservations.
  insert into executive.browser_usage_daily (usage_date, browser_seconds, calls)
  values (p_usage_date, p_reserve_seconds, 1)
  on conflict (usage_date) do update
    set browser_seconds = executive.browser_usage_daily.browser_seconds
                          + excluded.browser_seconds,
        calls = executive.browser_usage_daily.calls + 1
    where executive.browser_usage_daily.browser_seconds
          + excluded.browser_seconds <= p_cap_seconds
  returning executive.browser_usage_daily.browser_seconds,
            executive.browser_usage_daily.calls
       into v_seconds, v_calls;

  if found then
    return query select true, v_seconds, v_calls;
    return;
  end if;

  -- The WHERE refused the update: the day is at/over the cap.
  select b.browser_seconds, b.calls into v_seconds, v_calls
    from executive.browser_usage_daily b
   where b.usage_date = p_usage_date;
  return query select false, coalesce(v_seconds, 0), coalesce(v_calls, 0);
end;
$$;

create or replace function executive.settle_browser_budget(
  p_usage_date date,
  p_delta_seconds integer
)
returns table (browser_seconds integer, calls integer)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_seconds integer;
  v_calls integer;
begin
  if p_usage_date is null or p_delta_seconds is null then
    raise exception 'settle_browser_budget: invalid arguments';
  end if;

  -- Adjust a prior reservation to the actual elapsed seconds
  -- (delta = actual - reserved, usually negative). Never below zero.
  insert into executive.browser_usage_daily (usage_date, browser_seconds, calls)
  values (p_usage_date, greatest(0, p_delta_seconds), 1)
  on conflict (usage_date) do update
    set browser_seconds = greatest(
          0, executive.browser_usage_daily.browser_seconds + p_delta_seconds)
  returning executive.browser_usage_daily.browser_seconds,
            executive.browser_usage_daily.calls
       into v_seconds, v_calls;

  return query select v_seconds, v_calls;
end;
$$;

-- ---------------------------------------------------------------------
-- 2. Atomic agent submission counter.
-- ---------------------------------------------------------------------
create or replace function executive.increment_agent_submissions(
  p_agent_id uuid
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  update executive.agents
     set submission_count = coalesce(submission_count, 0) + 1,
         last_submission_at = now()
   where id = p_agent_id
  returning submission_count into v_count;
  return v_count;  -- NULL when the agent row does not exist
end;
$$;

-- The Worker calls these through PostgREST RPC with the service-role
-- key. Nobody else gets execute: not anon, not authenticated members.
revoke all on function executive.reserve_browser_budget(date, integer, integer)
  from public, anon, authenticated;
revoke all on function executive.settle_browser_budget(date, integer)
  from public, anon, authenticated;
revoke all on function executive.increment_agent_submissions(uuid)
  from public, anon, authenticated;
grant execute on function executive.reserve_browser_budget(date, integer, integer)
  to service_role;
grant execute on function executive.settle_browser_budget(date, integer)
  to service_role;
grant execute on function executive.increment_agent_submissions(uuid)
  to service_role;

-- ---------------------------------------------------------------------
-- 3. Idempotency keys for the multi-row filing paths.
-- ---------------------------------------------------------------------
alter table executive.research_entries
  add column if not exists idempotency_key text;
create unique index if not exists research_entries_agent_idempotency_key
  on executive.research_entries (agent_id, idempotency_key)
  where idempotency_key is not null;

-- Knowledge rows gain the filing agent (provenance already recorded it
-- in public.executive_research; the knowledge row itself had no agent
-- attribution) plus the idempotency key.
alter table executive.knowledge
  add column if not exists agent_id uuid references executive.agents(id)
    on delete set null,
  add column if not exists idempotency_key text;
create unique index if not exists knowledge_agent_idempotency_key
  on executive.knowledge (agent_id, idempotency_key)
  where idempotency_key is not null;

alter table executive.agent_memory_entries
  add column if not exists idempotency_key text;
create unique index if not exists agent_memory_entries_agent_idempotency_key
  on executive.agent_memory_entries (created_by_agent_id, idempotency_key)
  where idempotency_key is not null;

insert into executive.audit_log (actor, action, target, target_type, target_id, result, detail)
values ('executive-agent-muse', 'apply_migration', 'supabase:bimmfmydbmooarobilsq/remaining repairs step 27', 'database', 'bimmfmydbmooarobilsq', 'ok',
        jsonb_build_object('migration', '20261216_remaining_repairs',
                           'functions', jsonb_build_array('reserve_browser_budget', 'settle_browser_budget', 'increment_agent_submissions'),
                           'idempotency_columns', jsonb_build_array('research_entries', 'knowledge', 'agent_memory_entries'),
                           'additive_only', true));

commit;
