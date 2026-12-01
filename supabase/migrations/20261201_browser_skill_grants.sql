-- Grants for the browser skill tables (20261201_browser_skill.sql).
-- Project: bimmfmydbmooarobilsq (ExecutiveAgent only).
--
-- Found live 2026-12-01: the Worker's browser_read returned "Browser
-- budget unavailable" because the service_role held no privilege on the
-- new tables. New tables in Supabase get grants only for postgres; the
-- Worker authenticates as service_role, so it needs explicit grants --
-- the same gap as the audit_log sequence in
-- 20261130_grant_audit_log_sequence.sql. Only service_role gets access:
-- the console does not read these tables in v1, and the owner completes
-- tasks through the Worker (service key), not through a member JWT.
--
-- Applied live 2026-12-01 and verified with a live browser_read.

begin;

grant select, insert, update, delete on executive.browser_tasks to service_role;
grant select, insert, update, delete on executive.browser_usage_daily to service_role;

commit;
