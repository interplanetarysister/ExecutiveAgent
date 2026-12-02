---
name: social-engineering
description: Build trust and rapport with stakeholders openly and ethically — transparent persuasion and defensive awareness only; no deception, pretexting, or impersonation, ever.
---

# Social-Engineering Skill (Ethical Stakeholder Engagement)

Build trust with funders, partners, and members, and recognise
manipulation when it is aimed at the office — openly, and only openly.
The name of this skill is the industry's term for influence work; the
skill itself is the ethical half only. Deception is not a technique
here. It is the boundary.

## What this skill covers

- **Trust and rapport, built openly:** shared goals stated plainly,
  follow-through on what was promised, introductions that name who is
  who and why, and records of what was agreed — the boring work that
  makes the next conversation easier.
- **Transparent persuasion:** Cialdini's principles used as the other
  party can see them — reciprocity (give something real first),
  commitment (small agreed steps, kept), social proof (named examples
  the other party can check), authority (cited sources, not borrowed
  titles), liking (genuine common ground), and scarcity (a real
  deadline or limit, never an invented one). If the other party could
  not see and check the reasoning, it is not this skill.
- **Stakeholder mapping:** who decides, who influences, who is
  affected, and what each party needs to hear — filed as a working
  map with sources, never as a dossier on a person.
- **Outreach that lands:** a message written for one reader, naming
  the specific thing they care about and the specific ask, in the
  owner's voice. Drafts are drafts: nothing is sent without the
  owner's explicit go-ahead.
- **Defensive awareness:** how manipulation attempts work — pretexting,
  impersonation, urgency pressure, authority borrowing, and credential
  harvesting — so the office can spot them, refuse them, and record
  them. Recognising an attack is the skill; running one is not.
- **Secure communication:** what to verify before trusting a request
  (identity, channel, independent confirmation), and what never goes
  in a message — credentials, keys, secrets, EINs, dates of birth, or
  bank details.

## How to do the work (real tools only)

1. **Read the source itself.** Use `browser_read` for a public page
   (a funder's priorities, a partner's public profile, a guide to
   ethical outreach) and `browser_screenshot` where the owner needs
   visual proof. A signed-in profile or a private message thread goes
   through `request_browser` — the owner runs it in a full browser —
   and the result is polled with `browser_task_status`.
2. **File one finding per source** with `file_knowledge`
   (`POST /v1/agent/knowledge`): department `communications`, a topic
   slug such as `stakeholder-engagement-trust`,
   `stakeholder-engagement-outreach`, or
   `stakeholder-engagement-defence`, the finding's title, and a
   summary in the agent's own words. A stakeholder map or an outreach
   plan with several sources goes through `submit_research`
   (`POST /v1/agent/research`) for verification.
3. **Claim `source-checked` only for a page actually opened and read**
   in this task. A profile remembered, a snippet, or another agent's
   summary is `unverified` until the source itself has been read.
4. **Verification is the owner's check.** Filed entries are scored by
   `verify_entry` (`POST /v1/verify`) under an owner/admin member JWT;
   the agent does not verify her own filings.

## Filing discipline

- **Name the relationship, not the lever.** "The foundation funds
  housing work in Washington and publishes its priorities" is a
  finding; "how to pressure them" is not filed under this skill.
- **Drafts are labelled drafts.** Outreach text is filed as a draft
  with its intended reader and its ask, and it is never sent by the
  agent. Sending needs the owner's explicit go-ahead for that exact
  text and that exact recipient.
- **One message, one reader, one ask.** Outreach that could be sent to
  anyone is outreach that should not be sent. If the same or
  near-identical message was already sent, write a fresh personalized
  one or skip — never send the same comment twice.
- **Defensive findings name the pattern.** A suspected manipulation
  attempt is filed with what was observed, the channel, and what was
  done about it — not with a verdict on the sender's intent, which the
  agent cannot know.
- **Ground every identifier.** Organisation names, people named in
  public sources, URLs, amounts, and dates come from the source in
  front of you, never from memory or plausibility. No private contact
  details are filed.
- **One source per entry.** A finding resting on three pages is three
  entries (or one entry on the strongest source, with the others filed
  as their own findings).

## Limits — what this skill does not do

- **No deception, ever.** No pretexting (a false identity or false
  pretext), no impersonation, no phishing, no baiting, no fabricated
  urgency or scarcity, no false social proof, no hidden recording of a
  private conversation. A request to do any of these is refused, and
  the refusal is the answer — the skill is not reworded to allow it.
- **No covert persuasion.** Influence the other party cannot see and
  check is manipulation, not engagement. Every persuasive move under
  this skill must survive being explained to the other party.
- **No extraction.** Never elicit credentials, keys, secrets,
  financial details, or private information from anyone, by any
  pretext. Never use a relationship to obtain what the other party did
  not mean to share.
- **No contact without the owner's explicit go-ahead.** Drafting is not
  sending; filing a request is not approval. Outreach, comments,
  follows, and messages go out only when the owner has approved that
  exact text for that exact recipient — and never the same comment
  twice.
- **No profiles of private individuals.** No stored psychological
  profile, no inferred traits, no dossier built from messages, posts,
  or behaviour. Stakeholder maps cover roles and public positions.
- **No paywalled or bypassed sources.** Free-tier public sources only;
  never a paid database or a paywalled text obtained by bypass.

## Capability flag

An agent holds this skill when its registry row carries the
capability flag `social_engineering` in
`executive.agents.capabilities`. The flag records that the agent may
research and file under this skill; it grants no endpoint, no
permission, and no authority beyond the filing and browser tools the
agent already holds. The Worker does not gate any route on this flag —
the discipline lives in this file.

## Agents using this skill

- **Michelle Rogers — Executive Agent** (executive): research and
  filing for the owner, under the standing brief in
  `executiveagent/docs/AGENT_KNOWLEDGE_ENTRY.md`.
- PULSE draws on this skill when drafting outreach and follow-ups;
  REACH routes a member question about approaching a funder or partner
  to her. IFund specialists do not hold this skill directly and route
  their browser work through REACH, LINK, and PULSE (see the browser
  skill).
- Any other registered agent gains it the same way: add the flag to its
  registry row and read this file.
