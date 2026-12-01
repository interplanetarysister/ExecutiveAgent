---
name: browser
description: Use a real browser to read public pages and to ask the owner to run full-browser work, so an agent can verify sources, check live pages, and complete tasks that need a browser -- the way Muse uses one.
---

# Browser Skill

An agent with the browser capability can use a real browser in two ways.
Both are real browser visits (JavaScript rendered), not plain HTTP fetches.

## The two paths

### 1. Direct (the agent drives the browser itself)

- `browser_read` — open a public page and read it as Markdown.
- `browser_screenshot` — capture a public page as a PNG, stored in R2 under
  `browser-screenshots/<task-id>.png`, for the owner to look at.

Direct reads are **logged-out and public-only**: no sign-in, no cookies, no
clicking, no typing, no forms. The browser is a fresh, anonymous visit.

**Cost guard (hard, enforced in the Worker, not a promise):** direct browser
time is metered by Cloudflare. The account-wide budget is **480
browser-seconds per UTC day (8 minutes)** — inside the Workers Free
10-minute daily allowance, and about 4 hours a month on Workers Paid,
inside its 10 included hours. When the budget is spent, `browser_read` and
`browser_screenshot` return 429 and the agent must use a request instead
or wait until tomorrow. Direct use can never incur a charge.

### 2. Request (the owner runs it in a full browser)

- `request_browser` — file a task: a URL (optional), a goal, and steps.
  The owner (or the owner's Muse) runs it in a full browser with sign-ins,
  clicking, typing, forms, and downloads — everything direct reads cannot
  do.
- `browser_task_status` — poll the task. `pending` means it has not run
  yet; `done` carries `result_text` and `result_summary`; `failed`
  carries `error`.

A request that would **change state** — sign in, submit, pay, purchase,
post, publish, delete, upload, check out, subscribe, register, send a
message, comment — is flagged `needs_owner_approval`. It must not run
until the owner says so. Read-only requests run without one.

## Which path to use

| Need | Path |
|---|---|
| Read a public page, check a claim, verify a source, read docs or a listing | Direct (`browser_read`) |
| Visual proof of a page for the owner | Direct (`browser_screenshot`) |
| A signed-in page, a form, a click-through, a download, anything interactive | Request (`request_browser`) |
| Budget spent (429) | Request, or wait until tomorrow |

## Rules

- **Source-checked means read.** Claim a finding "source-checked" only
  for a page actually opened and read through `browser_read` or a
  completed `request_browser` task. A URL pasted from memory, a search
  snippet, or a page never opened is unverified.
- **Report what the page actually says.** Never invent, paraphrase from
  memory, or fill in what a page "probably" contains. If the read failed
  or the page did not contain the fact, say so.
- **Public only, direct.** Never put credentials, tokens, or private URLs
  into a direct read. Never ask a direct read to sign in.
- **No contacting, submitting, or moving money without the owner's
  explicit go-ahead.** This is the standing rule for every agent; the
  browser does not change it. Filing a `request_browser` task is not
  approval — approval is the owner saying yes to that request.
- **One read per fact, then stop.** Do not re-read the same page to pad
  work. The daily budget is shared across all agents on the account.
- **Every browser action is audited.** Direct reads, screenshots, and
  requests all land in `executive.browser_tasks` with the agent, URL,
  goal, and result.

## Capability flags

An agent may use this skill only when its registry row carries the
capability flags: `browser_direct` for direct reads/screenshots,
`browser_request` for filing and polling requests. Without the flag the
tools return 403. The flags live in `executive.agents.capabilities`.

## Agents using this skill

- **Michelle Rogers — Executive Agent** (executive): research, verification.
- **LINK** (connections): check provider pages, OAuth status pages,
  connection repair flows, and provider documentation live.
- **PULSE** (outreach): check opportunity pages, grant listings, and
  distribution targets live before matching or drafting.
- **REACH** (front door): routes browser work to LINK and PULSE and reads
  live pages for member questions.
- Any other registered agent gains it the same way: add the flags to its
  registry row. IFund specialists (STORY, ORBIT, POLARIS, FORGE, ECHO,
  DISCOVER) route browser work through REACH, LINK, and PULSE; their
  training entries in the IFund repo name this skill.
