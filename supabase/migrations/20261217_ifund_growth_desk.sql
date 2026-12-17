-- Source only. Dedicated ExecutiveAgent project; do not apply to IFund DB.
begin;

-- These topics contain private executive operating notes. Historical vault
-- entries retain their existing member-read rules.
create policy ifund_private_growth_entries on executive.research_entries
  as restrictive for all to authenticated
  using (topic is null or topic not in ('ifund-funding-scout', 'ifund-marketing-progress')
    or (owner_id = (select auth.uid()) and (select public.executive_can('manage'))))
  with check (topic is null or topic not in ('ifund-funding-scout', 'ifund-marketing-progress')
    or (owner_id = (select auth.uid()) and (select public.executive_can('manage'))));

create policy ifund_private_growth_sources on executive.research_sources
  as restrictive for all to authenticated
  using (exists (select 1 from executive.research_entries e where e.id = entry_id))
  with check (exists (select 1 from executive.research_entries e where e.id = entry_id));

create policy ifund_private_growth_verifications on executive.verifications
  as restrictive for all to authenticated
  using (exists (select 1 from executive.research_entries e where e.id = entry_id))
  with check (exists (select 1 from executive.research_entries e where e.id = entry_id));

create policy ifund_private_growth_review_schedules on executive.review_schedules
  as restrictive for all to authenticated
  using (exists (select 1 from executive.research_entries e where e.id = entry_id))
  with check (exists (select 1 from executive.research_entries e where e.id = entry_id));

-- NOT VALID preserves any historical ownerless rows (still private under
-- the policy above); all new writes, including service writes, are checked.
alter table executive.research_entries
  add constraint ifund_growth_owner_required check (
    topic is null or topic not in ('ifund-funding-scout', 'ifund-marketing-progress')
    or owner_id is not null
  ) not valid;
create index if not exists ifund_growth_entries_owner_topic_idx
  on executive.research_entries (owner_id, topic, created_at desc)
  where topic in ('ifund-funding-scout', 'ifund-marketing-progress');

-- Manual fallback: atomic filing under caller's JWT and existing RLS;
-- no user ID or agent identity can be supplied by the browser.
create function executive.record_ifund_growth_note(
  p_topic text, p_title text, p_summary text, p_body text, p_source_url text
) returns uuid
language plpgsql security invoker set search_path = ''
as $$
declare
  v_owner uuid := auth.uid();
  v_id uuid;
  v_url text := nullif(btrim(p_source_url), '');
begin
  if v_owner is null or not public.executive_can('manage') then
    raise exception 'Executive manage permission required' using errcode = '42501';
  end if;
  if p_topic is null or p_topic not in ('ifund-funding-scout', 'ifund-marketing-progress')
    or length(coalesce(btrim(p_title), '')) not between 1 and 300
    or length(coalesce(btrim(p_summary), '')) not between 1 and 5000
    or length(coalesce(p_body, '')) > 6000
    or (v_url is not null and
      (length(v_url) > 2000 or v_url !~ '^https://[A-Za-z0-9.-]+(:443)?(/[^[:space:]]*)?$'))
  then
    raise exception 'Invalid growth note' using errcode = '22023';
  end if;
  insert into executive.research_entries (topic, title, summary, body, domain, status, owner_id)
  values (p_topic, btrim(p_title), btrim(p_summary), nullif(btrim(p_body), ''), 'industry', 'pending', v_owner)
  returning id into v_id;
  if v_url is not null then
    insert into executive.research_sources (entry_id, owner_id, title, url, source_type)
    values (v_id, v_owner, 'Source supplied with manual note', v_url, 'web');
  end if;
  return v_id;
end;
$$;
revoke all on function executive.record_ifund_growth_note(text, text, text, text, text) from public, anon;
grant execute on function executive.record_ifund_growth_note(text, text, text, text, text) to authenticated;

with registered as (
  insert into executive.agents (name, role, host, workspace, status, runtime, purpose, description, capabilities, notes)
  values ('IFund Marketing Research', 'ifund-marketing-research', 'cloudflare', 'ExecutiveAgent',
    'paused', 'cloudflare-workers',
    'Research IFund positioning, channels, and campaign marketing; maintain owner-only progress records. No sending, publishing, paid actions, or provider connections.',
    'Research-only IFund marketing recorder; the existing marketing automation is the runner.',
    '{"research_submission": true, "ifund_marketing_only": true}'::jsonb,
    'Paused and no key by default. Activate only after privacy policy and Worker enforcement are verified, with a separately vaulted agent key.')
  on conflict (name, host) do nothing
  returning id
)
insert into executive.audit_log (actor, action, target, target_type, target_id, result, detail)
select 'executive-growth-migration', 'register_agent', 'IFund Marketing Research', 'agent', id::text,
  'ok', '{"status":"paused","credential":"not configured"}'::jsonb
from registered;

commit;
