
// Guards the Agent memory deck page (docs/agent-memory-deck.html), ported
// from Mikki's Base44 idea on 2026-12-12 and wired to the ExecutiveAgent
// backend (executive.agent_memory_entries, migration step 22).
//
// What this proves: the page is gated (signed-out sign-in, active
// owner/admin membership required, no entries visible otherwise), talks
// to the executive schema with the owner_deck author shape, never seeds
// samples, imports pre-backend local entries only behind an explicit
// button and clears the local key only after success, keeps the six
// kinds + search/filter/edit/remove/clear/presentation, and renders user
// text via textContent, never innerHTML. RLS itself is proven in
// tests/migrations.test.mjs; the agent half in tests/agent-memory.test.mjs.
// What it cannot prove: runtime behavior in a real browser (session,
// focus, layout). That needs a device/browser check.

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const docsDir = fileURLToPath(new URL("../docs/", import.meta.url));
const page = readFileSync(join(docsDir, "agent-memory-deck.html"), "utf8");
const index = readFileSync(join(docsDir, "index.html"), "utf8");

test("memory deck: linked from the Executive home page and back", () => {
  assert.match(index, /href="agent-memory-deck\.html"/);
  assert.match(page, /href="index\.html"/);
  assert.match(page, /href="investor-tour\.html"/);
});

test("memory deck: keeps the six entry kinds, stored lowercase", () => {
  for (const kind of ["Fact", "Number", "Decision", "Person", "Quote", "Idea"]) {
    assert.match(
      page,
      new RegExp(`<option value="${kind.toLowerCase()}">${kind}</option>`),
      `missing kind ${kind}`,
    );
  }
});

test("memory deck: signed-out gate with password and no-signup magic link", () => {
  assert.match(page, /id="gate"/);
  assert.match(page, /signInWithPassword/);
  assert.match(page, /signInWithOtp/);
  // A sign-in link must never mint a new account (the console omits this).
  assert.match(page, /shouldCreateUser: false/);
  assert.match(page, /emailRedirectTo: location\.origin \+ location\.pathname/);
  assert.match(page, /persistSession: true/);
  assert.match(page, /id="signout"/);
  assert.match(page, /signOut\(\)/);
  // The app (and therefore any entries) starts hidden; signed-out shows
  // the gate only.
  assert.match(page, /<div id="app" hidden>/);
  assert.match(page, /if \(session\) await enter\(\);\s*\n\s*else show\("gate"\)/);
});

test("memory deck: only an active owner/admin membership sees the deck", () => {
  assert.match(page, /from\("executive_memberships"\)/);
  assert.match(page, /data\?\.active \? data\.role : null/);
  assert.match(page, /\["owner", "admin"\]\.includes\(role\)/);
  assert.match(page, /id="norole"/);
  assert.match(page, /if \(!canManage\(\)\) \{ show\("norole"\); return; \}/);
  // Leaving the app state drops loaded entries from memory.
  assert.match(page, /if \(state !== "app"\) \{ entries = \[\]/);
});

test("memory deck: CRUD goes through the executive schema as owner_deck rows", () => {
  assert.match(page, /sb\.schema\("executive"\)/);
  assert.match(page, /from\("agent_memory_entries"\)/);
  assert.match(page, /\.order\("created_at", \{ ascending: false \}\)/);
  assert.match(page, /created_by: me\.id, created_via: "owner_deck"/);
  assert.match(page, /\.select\(COLUMNS\)\.single\(\)/);
  // Edit reuses the form and stamps updated_at; delete is by id;
  // clear-all is the not-null delete behind a confirm.
  assert.match(page, /\.update\(\{ \.\.\.payload, updated_at: new Date\(\)\.toISOString\(\) \}\)/);
  assert.match(page, /\.delete\(\)\.eq\("id", entry\.id\)/);
  assert.match(page, /\.delete\(\)\.not\("id", "is", null\)/);
  assert.match(page, /confirm\(`Remove all \$\{entries\.length\} entries\?`\)/);
  assert.match(page, /textContent = "Edit"/);
  assert.match(page, /textContent = "Remove"/);
});

test("memory deck: no sample seeding anywhere", () => {
  assert.doesNotMatch(page, /samples\(\)/);
  assert.doesNotMatch(page, /Launch freeze starts 7 Nov",\s*\n\s*detail:/);
  assert.doesNotMatch(page, /localStorage\.setItem\(KEY/);
});

test("memory deck: local import is offered, guarded, and clears only after success", () => {
  assert.match(page, /agent-memory-entries-v1/);
  // Samples never import.
  assert.match(page, /e\.source !== "sample"/);
  // Explicit button + dismiss that keeps local data.
  assert.match(page, /id="importBtn"/);
  assert.match(page, /id="importDismiss"/);
  // tag -> kind lowercase, ts -> created_at, batch insert as owner rows.
  assert.match(page, /String\(e\.tag \|\| ""\)\.trim\(\)\.toLowerCase\(\)/);
  assert.match(page, /created_at: created/);
  assert.match(page, /\.insert\(rows\)/);
  // The local key is removed only on the success path, after the
  // error return.
  const importBlock = page.slice(page.indexOf('$("importBtn")'));
  const errorReturn = importBlock.indexOf("Import failed, local entries kept");
  const clearKey = importBlock.indexOf("localStorage.removeItem(KEY)");
  assert.ok(errorReturn > -1 && clearKey > errorReturn,
    "local key cleared only after a successful import");
});

test("memory deck: errors are shown and form text is kept on failure", () => {
  assert.match(page, /Could not load entries: /);
  assert.match(page, /Could not save: /);
  assert.match(page, /Could not remove: /);
  assert.match(page, /Could not clear: /);
  // resetForm runs only after a successful save.
  const submitBlock = page.slice(page.indexOf('$("addForm")'));
  assert.ok(
    submitBlock.indexOf("resetForm();") < submitBlock.indexOf("Could not save"),
    "form resets on success, not in the error path",
  );
});

test("memory deck: search, filter, and presentation are wired", () => {
  assert.match(page, /id="search"/);
  assert.match(page, /aria-pressed/);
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
