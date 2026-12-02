---
name: economics
description: Research economics for a startup — market sizing, unit economics, pricing, and valuation benchmarks — and file models whose inputs, method, and date are all stated.
---

# Economics Skill

Research the economics of a market, a product, or a fundraising
platform, and file models a later reader can check and re-run. A model
is only as good as its inputs: every number filed under this skill
carries its source, its method, and its date, and every forecast is
labelled as a forecast.

## What this skill covers

- **Market sizing:** total, serviceable, and obtainable market, with
  the method stated (top-down from a published total, or bottom-up
  from price times reachable customers) and the source for each input.
- **Unit economics:** cost to acquire a user or donor, lifetime value,
  contribution per transaction, payback period — each with the inputs
  shown, never as a bare ratio.
- **Pricing and fees:** what a fee structure does to each side of a
  transaction, who bears a processing cost, and what changes when a
  rate or a cap moves.
- **Valuation benchmarks:** what comparable companies or rounds imply,
  as a range with the comparables named — never a single number
  presented as "the" valuation.
- **Incentives and trade-offs:** what a grant, a fee waiver, a match,
  or a deadline changes about behaviour, and who pays for it.
- **The fundraising economy:** donor behaviour, platform take rates,
  and the difference between pledged, cleared, and received funds —
  only cleared, received funds count toward the $450,000 verified
  received-capital objective.

## How to do the work (real tools only)

1. **Read the data source itself.** Use `browser_read` for a public
   page (a statistics release, a market report's public summary, a
   regulator's figures, a provider's pricing page) and
   `browser_screenshot` where the owner needs visual proof. A signed-in
   dashboard or a downloadable dataset goes through `request_browser`
   — the owner runs it in a full browser — and the result is polled
   with `browser_task_status`.
2. **File one finding per source** with `file_knowledge`
   (`POST /v1/agent/knowledge`): department `finance`, a topic slug
   such as `economics-market-sizing`, `economics-unit-economics`, or
   `economics-pricing`, the finding's title, and a summary in the
   agent's own words. A multi-source model goes through
   `submit_research` (`POST /v1/agent/research`) for verification.
3. **Claim `source-checked` only for a page actually opened and read**
   in this task. A figure remembered, a snippet, or another agent's
   summary is `unverified` until the source itself has been read.
4. **Verification is the owner's check.** Filed entries are scored by
   `verify_entry` (`POST /v1/verify`) under an owner/admin member JWT;
   the agent does not verify her own filings.

## Filing discipline

- **Show the arithmetic.** A market size is filed as its inputs and
  its calculation ("12,000 organisations x $400/year = $4.8M"), not
  as a bare total. A reader must be able to re-run it.
- **Date-stamp every figure.** "As published 2026-11-15" or "read
  2026-12-01". An undated number is filed as undated, never silently
  treated as current.
- **Separate observed data, estimate, and forecast.** Observed: what a
  source measured. Estimate: what the agent calculated from observed
  inputs. Forecast: what the agent expects. The three are never filed
  under the same label.
- **Name the method and its limits.** Top-down or bottom-up, which
  comparables, which assumptions, and what would move the answer most.
  A model without stated limits is filed as incomplete, not as
  precise.
- **Ground every identifier.** Organisation names, dataset titles,
  URLs, amounts, and dates come from the source in front of you, never
  from memory or plausibility.
- **One source per entry.** A finding resting on three pages is three
  entries (or one entry on the strongest source, with the others filed
  as their own findings).

## Limits — what this skill does not do

- **No invented statistics.** No figure without a source, no source
  without a URL or a named publication, no "typical" number presented
  as data. If the data does not exist in a public source, the filing
  says so.
- **No forecast presented as fact.** A projection is a projection,
  with its assumptions attached. It is never filed as what will
  happen.
- **No investment advice.** Valuation benchmarks inform a discussion;
  they are not a recommendation to invest, to accept a round, or to
  set a price. See the investing skill for that boundary.
- **No paywalled or bypassed sources.** Free-tier public sources only;
  never a paid database or a paywalled text obtained by bypass. Public
  releases from statistics agencies and regulators are the first
  resort; a vendor's public summary is filed as a vendor claim, not as
  independent data.
- **No contacting, submitting, or moving money without the owner's
  explicit go-ahead.** This is the standing rule for every agent; this
  skill does not change it.

## Capability flag

An agent holds this skill when its registry row carries the
capability flag `economics` in `executive.agents.capabilities`.
The flag records that the agent may research and file under this
skill; it grants no endpoint, no permission, and no authority beyond
the filing and browser tools the agent already holds. The Worker does
not gate any route on this flag — the discipline lives in this file.

## Agents using this skill

- **Michelle Rogers — Executive Agent** (executive): research and
  filing for the owner, under the standing brief in
  `executiveagent/docs/AGENT_KNOWLEDGE_ENTRY.md`.
- PULSE draws on this skill when matching opportunities and grants and
  when weighing what a fee or a waiver does to a campaign; REACH routes
  a member question about costs, pricing, or runway to her. IFund
  specialists do not hold this skill directly and route their browser
  work through REACH, LINK, and PULSE (see the browser skill).
- Any other registered agent gains it the same way: add the flag to its
  registry row and read this file.
