// Guards the Agent memory deck page (docs/agent-memory-deck.html), ported
// from Mikki's Base44 idea on 2026-12-12.
//
// What this proves: the page ships with the idea's core contract — the six
// entry kinds, browser-local persistence under its storage key, search /
// filter / remove / clear, and the presentation deck with keyboard control —
// and that user text is rendered via textContent, never innerHTML.
// What it cannot prove: runtime behavior in a real browser (localStorage,
// focus, layout). That needs a device/browser check.

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const docsDir = fileURLToPath(new URL("../docs/", import.meta.url));
const page = readFileSync(join(docsDir, "agent-memory-deck.html"), "utf8");
const index = readFileSync(join(docsDir, "index.html"), "utf8");

test("memory deck: linked from the Executive home page", () => {
  assert.match(index, /href="agent-memory-deck\.html"/);
  assert.match(page, /href="index\.html"/);
});

test("memory deck: keeps the six entry kinds from the Base44 idea", () => {
  for (const kind of ["Fact", "Number", "Decision", "Person", "Quote", "Idea"]) {
    assert.match(page, new RegExp(`<option>${kind}</option>`), `missing kind ${kind}`);
  }
});

test("memory deck: entries persist browser-locally under the idea's key", () => {
  assert.match(page, /agent-memory-entries-v1/);
  assert.match(page, /localStorage\.setItem\(KEY, JSON\.stringify\(entries\)\)/);
  // No backend: the page must not call a server with the entries.
  assert.doesNotMatch(page, /\bfetch\s*\(/);
});

test("memory deck: an emptied deck stays empty (no sample re-seed)", () => {
  // Samples seed only when the storage key is absent; Clear all stores "[]".
  assert.match(page, /if \(raw === null\)/);
  assert.doesNotMatch(page, /parsed\.length === 0[^\n]*samples/);
});

test("memory deck: search, filter, remove, and clear are wired", () => {
  assert.match(page, /id="search"/);
  assert.match(page, /aria-pressed/);
  assert.match(page, /textContent = "Remove"/);
  assert.match(page, /confirm\(`Remove all \$\{entries\.length\} entries\?`\)/);
});

test("memory deck: presentation builds cover, entry, and closing slides", () => {
  assert.match(page, /What we know so far/);
  assert.match(page, /End of deck/);
  assert.match(page, /aria-label="Presentation"/);
  for (const key of ["Escape", "ArrowRight", "ArrowLeft", "PageDown", "PageUp"]) {
    assert.match(page, new RegExp(`"${key}"`), `missing keyboard control ${key}`);
  }
});

test("memory deck: user text renders via textContent, never innerHTML", () => {
  assert.doesNotMatch(page, /\.innerHTML\s*=/);
});
