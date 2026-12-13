
// Guards the investor guided tour (docs/investor-tour.html): a static,
// sendable walkthrough of Interplanetary Fund and the Executive Agent
// platform with honest live-vs-roadmap labeling.
//
// What this proves: the page exists and is linked from the Executive
// home and the memory deck, the tour controls are wired (Next/Back,
// progress, step nav, keyboard), live/roadmap badges are present, the
// verified anchors are stated (live campaigns, 7% withdrawal fee,
// contact), and no forbidden claims appear (no entity-form claim, no
// promised returns, no keep-everything or invest-now language, no
// invented traction numbers). Reachability is also covered by
// tests/docs-links.test.mjs.
// What it cannot prove: runtime behavior in a real browser.

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const docsDir = fileURLToPath(new URL("../docs/", import.meta.url));
const tourPath = join(docsDir, "investor-tour.html");
const page = existsSync(tourPath) ? readFileSync(tourPath, "utf8") : "";
const index = readFileSync(join(docsDir, "index.html"), "utf8");
const deck = readFileSync(join(docsDir, "agent-memory-deck.html"), "utf8");

test("investor tour: page exists and is linked from home and deck", () => {
  assert.ok(existsSync(tourPath), "docs/investor-tour.html exists");
  assert.match(index, /href="investor-tour\.html"/);
  assert.match(deck, /href="investor-tour\.html"/);
  assert.match(page, /href="index\.html"/);
  assert.match(page, /href="agent-memory-deck\.html"/);
});

test("investor tour: step controls, progress, and keyboard are wired", () => {
  assert.match(page, /id="next"/);
  assert.match(page, /id="back"/);
  assert.match(page, /id="restart"/);
  assert.match(page, /role="progressbar"/);
  assert.match(page, /Step \$\{index \+ 1\} of \$\{STEPS\.length\}/);
  assert.match(page, /aria-current", "step"/);
  for (const key of ["ArrowRight", "ArrowLeft", "Home", "End"]) {
    assert.match(page, new RegExp(`"${key}"`), `missing keyboard control ${key}`);
  }
  // Eight steps, matching the suggested structure.
  assert.equal((page.match(/name: "/g) || []).length, 8, "eight tour steps");
});

test("investor tour: live and roadmap are labeled, anchors are verified facts", () => {
  assert.match(page, /badge: "Live now"/);
  assert.match(page, /badge: "Roadmap"/);
  assert.match(page, /not live yet/i);
  assert.match(page, /woman-owned, woman-developed, AI-powered/);
  assert.match(page, /Michelle Rogers \(Mikki\)/);
  assert.match(page, /Everett, Washington/);
  assert.match(page, /live at interplanetaryfund\.com/i);
  assert.match(page, /real campaigns since November 2026/i);
  assert.match(page, /pre-revenue/i);
  // Fee transparency, stated the verified way: 7% at withdrawal,
  // creator-side, not added to the supporter's gift.
  assert.match(page, /7%, applied when the creator withdraws/);
  assert.match(page, /not added on top of a supporter's gift/);
  assert.match(page, /support@interplanetaryfund\.com/);
  assert.match(page, /https:\/\/interplanetaryfund\.com/);
  // Informational framing, not a solicitation.
  assert.match(page, /not an offer to sell securities/);
  assert.match(page, /start a conversation/i);
});

test("investor tour: no forbidden or invented claims", () => {
  for (const phrase of [
    /S-corp/i,
    /guaranteed/i,
    /keep 100%/i,
    /invest now/i,
    /guarantee[sd]? returns/i,
    /\b\d+(\.\d+)?[kKmM]?\+?\s+(users|campaigns|creators|supporters)\b/,
    /\$\s?\d[\d,]*\s+(raised|revenue|ARR|MRR)/i,
    /limited time/i,
    /act now/i,
  ]) {
    assert.doesNotMatch(page, phrase, `tour must not claim ${phrase}`);
  }
});

test("investor tour: static and textContent-safe, no external calls", () => {
  assert.doesNotMatch(page, /\.innerHTML\s*=/);
  assert.doesNotMatch(page, /\bfetch\s*\(/);
  assert.doesNotMatch(page, /<link[^>]+href="https?:/i, "no external fonts/styles");
  assert.doesNotMatch(page, /<script[^>]+src=/i, "no external scripts");
  assert.match(page, /textContent = text/);
});
