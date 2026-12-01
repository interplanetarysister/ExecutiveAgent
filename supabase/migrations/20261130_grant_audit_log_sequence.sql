-- Grant the service role access to the audit_log id sequence.
-- Project: bimmfmydbmooarobilsq (ExecutiveAgent only).
--
-- Root cause found live 2026-11-30: knowledge filings via POST
-- /v1/agent/knowledge wrote their knowledge rows, research artifact
-- rows and agent counters, but the Worker's audit_log insert failed
-- with PostgREST 403 "permission denied for sequence audit_log_id_seq".
-- The service_role held INSERT on every audit_log column and the
-- service_all RLS policy allowed it, but it held no privilege on the
-- sequence behind the id default nextval('executive.audit_log_id_seq').
-- PostgREST needs USAGE + SELECT on the sequence to call nextval.
-- Direct SQL inserts (postgres role) worked, which hid the gap.
-- Applied live 2026-11-30 and verified with
-- has_sequence_privilege('service_role', 'executive.audit_log_id_seq',
-- 'USAGE') / ('SELECT') = true. A filing made after this grant must
-- report audit_stored true in its 201 response.

grant usage, select on sequence executive.audit_log_id_seq to service_role;
