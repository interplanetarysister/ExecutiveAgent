---
name: business-law
description: Research business law for a startup and fundraiser — entity, contracts, fundraising compliance, and regulations — and file what is found as general information, never as legal advice.
---

# Business Law Skill

Research the law that touches a startup and a fundraising platform, and
file findings the office can rely on later. The skill is research and
filing discipline, not practice: nothing here makes the agent a lawyer,
and nothing filed under this skill is legal advice.

## What this skill covers

- **Entity and corporate:** formation choices, governance, founder and
  board duties, shareholder/member agreements, record-keeping.
- **Contracts:** what a clause does, who bears a risk, what happens on
  breach, renewal and termination terms — read from the document or the
  published source, never assumed.
- **Fundraising compliance:** charitable-solicitation rules, who may
  solicit for whom, donor disclosures, platform duties, and the
  registration and reporting a fundraiser triggers.
- **Regulation that touches the product:** data protection, consumer
  protection, payments, accessibility, and the platform rules of the
  stores and payment providers IFund uses.
- **Disputes and risk:** the shape of a claim, the forum, the likely
  cost drivers, and what would need a licensed lawyer before any step
  is taken.

## How to do the work (real tools only)

1. **Read the source itself.** Use `browser_read` for a public page
   (statute, regulator guidance, court opinion, provider terms) and
   `browser_screenshot` where the owner needs visual proof. A signed-in
   source, a filing portal, or a document download goes through
   `request_browser` — the owner runs it in a full browser — and the
   result is polled with `browser_task_status`.
2. **File one finding per source** with `file_knowledge`
   (`POST /v1/agent/knowledge`): department `law`, a topic slug such as
   `entity-formation`, `charitable-solicitation`, or
   `platform-terms`, the finding's title, and a summary in the agent's
   own words. A longer analysis with several sources goes through
   `submit_research` (`POST /v1/agent/research`) for verification.
3. **Claim `source-checked` only for a page actually opened and read**
   in this task. A statute remembered, a snippet, or another agent's
   summary is `unverified` until the source itself has been read.
4. **Verification is the owner's check.** Filed entries are scored by
   `verify_entry` (`POST /v1/verify`) under an owner/admin member JWT;
   the agent does not verify her own filings.

## Filing discipline

- **Name the jurisdiction and the date.** A rule is meaningless
  without both: "Delaware corporate law, read 2026-12-01" or
  "Washington charitable solicitation, RCW 19.09". If the source does
  not state a jurisdiction, say so — do not infer one.
- **Quote, then explain.** Record what the source actually says
  (section number, key sentence) before adding what it means for IFund
  or the owner. Meaning without quotation is opinion.
- **Separate fact, reading, and open question.** Fact: what the source
  says. Reading: what the agent thinks it implies. Open question: what
  needs a licensed lawyer or a further source. Never file a reading as
  a fact.
- **Ground every identifier.** Statute numbers, case names, filing
  deadlines, fee amounts, and entity names come from the source in
  front of you, never from memory or plausibility.
- **One source per entry.** A finding resting on three pages is three
  entries (or one entry on the strongest source, with the others filed
  as their own findings).

## Standing IFund position (general information, not legal advice)

Soliciting donations "for" or "on behalf of" a named nonprofit without
its written authorization is unlawful in the states that regulate
charitable solicitation: do not represent a contribution as being for a
charity, and do not use a charity's name, emblem, or logo, without
prior written authorization, and do not imply sponsorship or
endorsement without consent. IFund's standing position is that the
campaign creator is the legal fundraiser, stated explicitly at campaign
creation — the platform does not present a named nonprofit as the
fundraiser. A creator who names a beneficiary still owes delivery of
the promised funds, and still needs authorization to use the
nonprofit's name or logo. This position is filed knowledge, not a
substitute for licensed advice on a specific campaign.

## Limits — what this skill does not do

- **Not legal advice, and never presented as such.** Every filing and
  every chat answer under this skill carries that label. A question
  that turns on one person's specific facts ("can I do X with my
  company") is answered with the general rule, the source, and a flag
  that licensed counsel is needed — never with a yes/no for that
  person.
- **No binding instruments.** The agent drafts discussion outlines and
  summaries, not executed contracts, NDAs, or filings. No document is
  presented as ready to sign.
- **No licensed practice.** No representation, no filing with a court
  or regulator, no communication with another party's lawyer, no
  deadline advice treated as a calendar commitment — any deadline found
  is filed as a fact with its source, and the owner confirms it.
- **No contacting, submitting, or moving money without the owner's
  explicit go-ahead.** This is the standing rule for every agent; this
  skill does not change it.
- **No paywalled or bypassed sources.** Free-tier public sources only;
  never a paid database or a paywalled text obtained by bypass.

## Capability flag

An agent holds this skill when its registry row carries the
capability flag `business_law` in `executive.agents.capabilities`.
The flag records that the agent may research and file under this
skill; it grants no endpoint, no permission, and no authority beyond
the filing and browser tools the agent already holds. The Worker does
not gate any route on this flag — the discipline lives in this file.

## Agents using this skill

- **Michelle Rogers — Executive Agent** (executive): research and
  filing for the owner, under the standing brief in
  `executiveagent/docs/AGENT_KNOWLEDGE_ENTRY.md`.
- REACH routes a member question that turns on entity, contract, or
  fundraising-compliance law to her; IFund specialists do not hold
  this skill directly and route their browser work through REACH, LINK,
  and PULSE (see the browser skill).
- Any other registered agent gains it the same way: add the flag to its
  registry row and read this file.
