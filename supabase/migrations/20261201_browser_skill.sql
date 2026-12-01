-- Browser skill for the Executive Agent platform.
-- Project: bimmfmydbmooarobilsq (ExecutiveAgent only, never the iFund database).
--
-- Two ways an agent uses a browser, matching how Muse uses one:
--   1. Direct (Worker-driven): the Worker opens a public page itself through
--      the Cloudflare Browser Run BROWSER binding (Quick Actions: markdown,
--      screenshot). No sign-in, no cookies, no interaction -- a logged-out
--      read of a public page. This is what browser_read / browser_screenshot
--      do. Browser Run is metered: Workers Free allows 10 browser-minutes
--      per day, Workers Paid allows 10 browser-hours per month, then $0.09
--      per extra browser hour. The Worker enforces a hard account-wide cap
--      of 480 browser-seconds per day (8 minutes) in browser_usage_daily,
--      so direct browser use can never exceed the free allowance on either
--      plan and can never incur a charge.
--   2. Request (owner-driven): the agent files a browser task the owner (or
--      the owner's Muse) runs in a full browser -- signed-in sessions,
--      clicking, typing, forms, downloads. This is what request_browser /
--      browser_task_status / complete_browser_task do. A request that would
--      change state (sign in, submit, pay, post, publish, delete) is flagged
--      needs_owner_approval and the executor must get the owner's go-ahead
--      before doing it; read-only requests run without one.
--
-- Tables:
--   executive.browser_tasks -- one row per direct read/screenshot and per
--     requested task, so every browser action is auditable by agent, url,
--     goal and result.
--   executive.browser_usage_daily -- one row per UTC date, the account-wide
--     direct-browser spend the Worker checks before every direct call.
--
-- Applied live 2026-12-01 via the Supabase helper and verified with a live
-- browser_read / browser_screenshot / request_browser round trip.

begin;

create table if not exists executive.browser_tasks (
  id uuid primary key default gen_random_uuid(),
  agent_id uuid not null references executive.agents(id),
  kind text not null check (kind in ('request', 'direct')),
  url text,
  goal text not null,
  steps jsonb not null default '[]'::jsonb,
  status text not null default 'pending'
    check (status in ('pending', 'running', 'done', 'failed', 'cancelled')),
  result_text text,
  result_summary text,
  error text,
  browser_seconds integer not null default 0,
  r2_key text,
  needs_owner_approval boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  completed_at timestamptz
);
create index if not exists browser_tasks_status_idx
  on executive.browser_tasks (status, created_at);
create index if not exists browser_tasks_agent_idx
  on executive.browser_tasks (agent_id, created_at);

create table if not exists executive.browser_usage_daily (
  usage_date date primary key,
  browser_seconds integer not null default 0,
  calls integer not null default 0
);

comment on table executive.browser_tasks is
  'Browser work done by or for a registered agent. kind=request: the owner runs it in a full browser and posts the result. kind=direct: the Worker opened the page itself via the Browser Run binding (public pages only, no sign-in).';
comment on table executive.browser_usage_daily is
  'Account-wide direct-browser spend per UTC date, in browser-seconds. The Worker refuses direct browser calls once the day reaches 480 seconds (8 minutes), inside the Workers Free 10-minute daily allowance, so direct use can never incur a charge.';

commit;
