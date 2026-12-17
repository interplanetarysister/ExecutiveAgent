# IFund funding scout and marketing desk

- **Executive console:** Funding → Grant applications and IFund funding scout; IFund Marketing → private progress.
- **State:** Source only until the release gate. A saved note is not an application, publication, or confirmed outcome.
- **Runner:** Reuse IFund Marketing & Publishing. Do not start another cron. Use the separately authorized executive identity for funding scout records.
- **Scope:** IFund itself, no unapproved costs. Research and draft only. Don't contact people, submit forms, accept terms, publish, connect accounts, or pay. Do not include private contact details, signed links, tokens, receipts, or application content in Git. Keep marketing promotion to existing verified IFund campaigns; other platform prospects can only be invited to join IFund if separate outreach authorization exists.

## Filing contract

Use the existing Executive MCP `submit_research` or REST `POST /v1/agent/research` with a vaulted approved agent key; never place it in a workflow prompt. Do not send records until migration 28 and the matching Worker guard are deployed and role privacy is verified.

- Marketing topic `ifund-marketing-progress`: title, summary, body identifying status (idea/draft/blocked/verified), date checked, public evidence, blockers, and next action. Do not describe drafts or absence of provider data as publication or zero activity.
- Funding topic `ifund-funding-scout`: title, summary, body with program, eligibility, deadline and time zone if verified, no fee or separately confirmed waiver, evidence status and next action. Funding research is not filed as an application or counted as cash. An application already reported as submitted belongs separately in `executive.application_submissions`; leave absent receipt/timing fields unknown.
- Set `domain: "industry"` and reuse the same stable `idempotency_key` for a given filing. Use at most one short official public source URL per fact if available; a private signed link never belongs here. Keep unverified information labeled.
- A real receipt is a successful response with the stored `id`, under the expected executive owner. An authenticated owner can also save a note using the console form; it saves the source atomically. The runner must report failure when it cannot file; it must not claim the note was recorded.

## Release and verification

1. Confirm exact source revision, dedicated ExecutiveAgent project, free allocations and release authorization. Apply migration 28 first.
2. Verify direct PostgREST with legitimate roles: intended owner sees their entry and nested source; a second privileged user, researcher, viewer and anonymous cannot read it or append evidence. Unrelated vault records continue to work.
3. Deploy the exact matching Worker files to the dedicated Executive account using the existing secret-preserving runbook. Verify `/health` build SHA, and file a synthetic marketing note via the actual MCP key and verify stable-key replay. Verify scoped key cannot enter the funding scout or use unrelated capabilities. Remove the synthetic test records in a separately approved cleanup or clearly mark them synthetic.
4. Confirm the static console serves the reviewed branch artifact in an authorized preview, then promote to GitHub Pages only with explicit release approval. Verify signed-in phone-sized reading and recording, and that application data is not read by non-management roles. Production visibility is not inferred from a PR.
5. Activate the paused marketing identity, store only the key hash in the registry, and vault the bearer key outside Git. Use the existing runner only after it can use that vault path safely. If the automation cannot authenticate or a zero-cost allowance cannot be proven, leave its output private for manual entry.
