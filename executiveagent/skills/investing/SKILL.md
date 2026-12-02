---
name: investing
description: Research early-stage investing for a startup — metrics, valuation, term sheets, and dilution — and file analyses that are general education, never investment advice.
---

# Investing Skill

Research how early-stage investing works and file analyses the owner
can use in a discussion with a funder, a partner, or the board. The
skill is analysis and filing discipline: it informs a decision, it
never makes one, and nothing filed under it is investment advice.

## What this skill covers

- **Startup metrics:** ARR, burn rate, runway, growth, retention, and
  what each one does — and does not — prove about a company. Every
  metric is filed with its inputs and its period.
- **Valuation:** methods (comparables, discounted cash flow, scorecard,
  risk-factor) and what each assumes; a valuation is always filed as a
  range with its method and comparables named.
- **Term sheets:** what each term does — valuation and cap, discount,
  liquidation preference, participation, pro-rata, board control, and
  founder vesting — and who it favours. A term-sheet outline is a
  discussion draft, never a binding document.
- **Dilution and cap tables:** what a round does to each holder's
  percentage and to the option pool, with the share counts shown.
- **Scenario analysis:** what happens to runway, ownership, and control
  under a raise, a bridge, a down round, or no raise at all — each
  scenario with its assumptions stated.
- **Funding sources:** grants, revenue, angels, funds, and platform
  capital, and what each one costs in money, control, or time. For
  IFund, only cleared, received funds count toward the $450,000
  verified received-capital objective; pledged is not received.

## How to do the work (real tools only)

1. **Read the source itself.** Use `browser_read` for a public page
   (a fund's published terms, a grant listing, a market report, a
   provider's pricing page) and `browser_screenshot` where the owner
   needs visual proof. A signed-in portal, an application form, or a
   data room goes through `request_browser` — the owner runs it in a
   full browser — and the result is polled with `browser_task_status`.
2. **File one finding per source** with `file_knowledge`
   (`POST /v1/agent/knowledge`): department `finance`, a topic slug
   such as `investing-metrics`, `investing-valuation`,
   `investing-term-sheets`, or `investing-dilution`, the finding's
   title, and a summary in the agent's own words. A multi-source
   analysis goes through `submit_research` (`POST /v1/agent/research`)
   for verification.
3. **Claim `source-checked` only for a page actually opened and read**
   in this task. A figure remembered, a snippet, or another agent's
   summary is `unverified` until the source itself has been read.
4. **Verification is the owner's check.** Filed entries are scored by
   `verify_entry` (`POST /v1/verify`) under an owner/admin member JWT;
   the agent does not verify her own filings.

## Filing discipline

- **Show the inputs.** Runway is filed as cash, burn, and period
  ("$120,000 cash / $10,000 per month = 12 months"), dilution as share
  counts before and after. A ratio without inputs is not filed.
- **Date-stamp every figure.** A round, a benchmark, or a rate is
  filed with when it was published or read. An undated number is filed
  as undated, never silently treated as current.
- **Separate fact, model, and recommendation.** Fact: what a source
  says. Model: what the arithmetic implies under stated assumptions.
  Recommendation: none — this skill does not make one. If the owner
  asks for a recommendation, the answer is the options with their
  trade-offs and a flag that the decision is hers.
- **Name the comparables.** A valuation benchmark names the companies
  or rounds compared, their stage, and their date. An unnamed
  comparable is not a benchmark.
- **Ground every identifier.** Company names, fund names, round sizes,
  URLs, amounts, and dates come from the source in front of you, never
  from memory or plausibility.
- **One source per entry.** A finding resting on three pages is three
  entries (or one entry on the strongest source, with the others filed
  as their own findings).

## Limits — what this skill does not do

- **Not investment advice, and never presented as such.** Every filing
  and every chat answer under this skill carries that label. No
  personalized recommendation to invest, to accept or refuse a round,
  or to set a price — for the owner or for any third party.
- **No trades and no money movement.** No buying, selling, or
  transferring of securities or funds, and no instruction that moves
  money. Any payment or investment step needs the owner's explicit
  go-ahead, and this skill alone is never that go-ahead.
- **No binding documents.** Term-sheet outlines and cap-table models
  are discussion drafts. Nothing is presented as ready to sign, and
  anything that would bind the owner goes to licensed counsel first
  (see the business-law skill).
- **No private-company claims without a source.** A private company's
  metrics, valuation, or cap table are filed only from a source that
  states them; they are never estimated and presented as fact.
- **No paywalled or bypassed sources.** Free-tier public sources only;
  never a paid database or a paywalled text obtained by bypass.
- **No contacting or submitting without the owner's explicit
  go-ahead.** This is the standing rule for every agent; this skill
  does not change it.

## Capability flag

An agent holds this skill when its registry row carries the
capability flag `investing` in `executive.agents.capabilities`.
The flag records that the agent may research and file under this
skill; it grants no endpoint, no permission, and no authority beyond
the filing and browser tools the agent already holds. The Worker does
not gate any route on this flag — the discipline lives in this file.

## Agents using this skill

- **Michelle Rogers — Executive Agent** (executive): research and
  filing for the owner, under the standing brief in
  `executiveagent/docs/AGENT_KNOWLEDGE_ENTRY.md`.
- PULSE draws on this skill when matching funding opportunities and
  weighing what a round or a grant would cost in control or time;
  REACH routes a member question about raising, runway, or terms to
  her. IFund specialists do not hold this skill directly and route
  their browser work through REACH, LINK, and PULSE (see the browser
  skill).
- Any other registered agent gains it the same way: add the flag to its
  registry row and read this file.
