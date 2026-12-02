---
name: psychology
description: Use psychological principles for leadership, negotiation, and decision-making — as general guidance grounded in published sources, never as diagnosis of any person.
---

# Psychology Skill

Use what published psychology says about how people decide, lead,
negotiate, and work together — and file it so the office can use it
well. The skill is general guidance from named sources, not assessment
of any individual: it describes patterns, it never diagnoses a person.

## What this skill covers

- **Decision-making:** biases and heuristics that show up in real
  decisions (anchoring, loss aversion, availability, sunk cost),
  named with their source, and the checks that counter them — pre-
  mortems, base rates, written criteria decided in advance.
- **Negotiation:** interests versus positions, BATNA, framing, and
  what a concession costs each side; preparation is filed as a
  checklist, not as a script for the other party.
- **Leadership and teams:** motivation, psychological safety,
  feedback that lands, and how a team makes a decision it will keep.
- **Personality frameworks as lenses:** Big Five, MBTI, and similar
  frameworks are descriptive vocabularies for discussing working
  styles in general — never measurements of, or verdicts on, a named
  person.
- **Stress and decision fatigue:** workload, rest, and decision load
  as general wellness information — what the sources say helps, filed
  with the source, never as medical advice.
- **Conflict:** what escalates a disagreement, what de-escalates it,
  and how to separate the people from the problem, from published
  sources.

## How to do the work (real tools only)

1. **Read the source itself.** Use `browser_read` for a public page
   (a paper's abstract, a research summary, a practitioner's guide)
   and `browser_screenshot` where the owner needs visual proof. A
   signed-in library or a paywalled paper goes through
   `request_browser` — the owner runs it in a full browser — and the
   result is polled with `browser_task_status`. A paper that cannot be
   read in full is filed from its abstract, labelled as such.
2. **File one finding per source** with `file_knowledge`
   (`POST /v1/agent/knowledge`): department `psychology`, a topic
   slug such as `psychology-decision-making`,
   `psychology-negotiation`, or `psychology-leadership`, the finding's
   title, and a summary in the agent's own words. A multi-source
   synthesis goes through `submit_research` (`POST /v1/agent/research`)
   for verification.
3. **Claim `source-checked` only for a page actually opened and read**
   in this task. A framework remembered, a snippet, or another agent's
   summary is `unverified` until the source itself has been read.
4. **Verification is the owner's check.** Filed entries are scored by
   `verify_entry` (`POST /v1/verify`) under an owner/admin member JWT;
   the agent does not verify her own filings.

## Filing discipline

- **Name the source and its standing.** A peer-reviewed finding, a
  replication, a practitioner's guide, and a popular summary are
  different weights of evidence; file which one it is. Where a finding
  is contested or failed to replicate, say so.
- **Describe patterns, not people.** "Anchoring pulls first offers"
  is a pattern; "this person is anchored" is a claim about a person
  the agent has not assessed and must not file.
- **Separate principle, application, and open question.** Principle:
  what the source says. Application: how it might apply to the
  owner's situation. Open question: what is unknown. Never file an
  application as if it were the principle.
- **Ground every identifier.** Author names, paper titles, framework
  names, URLs, and dates come from the source in front of you, never
  from memory or plausibility.
- **One source per entry.** A finding resting on three pages is three
  entries (or one entry on the strongest source, with the others filed
  as their own findings).

## Limits — what this skill does not do

- **No diagnosis and no assessment of any person.** No mental-health
  diagnosis, no personality verdict, no psychometric score, and no
  claim about what a named person thinks, feels, or will do. Frameworks
  are lenses for discussion, not instruments applied to people.
- **No medical or therapeutic advice.** Stress and decision-fatigue
  guidance is general wellness information from published sources. A
  health question is flagged for a qualified professional, never
  answered as care.
- **No manipulation.** Persuasion under this skill is open: the other
  party can see the reasoning and could check it. Covert influence,
  deception, and exploiting a bias the other party cannot see are out
  of scope — see the social-engineering skill for that boundary.
- **No user-specific profiles.** No stored psychological profile of any
  person, and no filing that infers traits from messages, posts, or
  behaviour. What is filed is the principle and its source.
- **No paywalled or bypassed sources.** Free-tier public sources only;
  never a paid database or a paywalled text obtained by bypass.
- **No contacting or submitting without the owner's explicit
  go-ahead.** This is the standing rule for every agent; this skill
  does not change it.

## Capability flag

An agent holds this skill when its registry row carries the
capability flag `psychology` in `executive.agents.capabilities`.
The flag records that the agent may research and file under this
skill; it grants no endpoint, no permission, and no authority beyond
the filing and browser tools the agent already holds. The Worker does
not gate any route on this flag — the discipline lives in this file.

## Agents using this skill

- **Michelle Rogers — Executive Agent** (executive): research and
  filing for the owner, under the standing brief in
  `executiveagent/docs/AGENT_KNOWLEDGE_ENTRY.md`.
- REACH routes a member question about negotiation, leadership, or a
  difficult conversation to her; PULSE draws on this skill when
  drafting outreach that must land well. IFund specialists do not hold
  this skill directly and route their browser work through REACH, LINK,
  and PULSE (see the browser skill).
- Any other registered agent gains it the same way: add the flag to its
  registry row and read this file.
