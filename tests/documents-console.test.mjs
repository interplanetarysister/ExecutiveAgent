// Guards the Private Documents console handlers (docs/index.html
// documents()). Regression context, signed-in verification 2026-12-13:
// upload/list worked, but "Loading…" persisted above the table, delete
// clicks had no effect, and download gave no visible result.
//
// Root causes pinned here:
// - #docBody text was never cleared on the non-empty success branch.
// - Delete depended on native confirm()/alert(), which automated
//   browsers auto-dismiss (handler returned before any request) and
//   humans can miss; failures were silent.
// - Download clicked a detached anchor and reported nothing.
//
// Static assertions on the published console, following the
// memory-deck.test.mjs pattern. Runtime behavior still needs a
// signed-in browser check.

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const docsDir = fileURLToPath(new URL("../docs/", import.meta.url));
const index = readFileSync(join(docsDir, "index.html"), "utf8");

// The documents() function body, up to the next top-level function.
const start = index.indexOf("async function documents(app)");
const end = index.indexOf("async function testDocuments", start);
assert.ok(start >= 0 && end > start, "documents() must exist in docs/index.html");
const documentsFn = index.slice(start, end);

test("documents: Loading text is cleared before the table renders", () => {
  assert.match(documentsFn, /body\.className = "";\s*\n\s*body\.textContent = "";/);
});

test("documents: no native confirm/alert in the document handlers", () => {
  assert.doesNotMatch(documentsFn, /\bconfirm\s*\(/);
  assert.doesNotMatch(documentsFn, /\balert\s*\(/);
});

test("documents: delete is a two-step in-page confirm with status reporting", () => {
  assert.match(documentsFn, /confirm delete\?/);
  assert.match(documentsFn, /method: "DELETE"/);
  assert.match(documentsFn, /documentsFlash = "Deleted " \+ o\.name/);
  assert.match(documentsFn, /note\(status, "Could not delete " \+ o\.name/);
});

test("documents: download appends the anchor, revokes the URL, reports status", () => {
  assert.match(documentsFn, /document\.body\.append\(a\);/);
  assert.match(documentsFn, /a\.click\(\);/);
  assert.match(documentsFn, /URL\.revokeObjectURL\(url\)/);
  assert.match(documentsFn, /note\(status, "Downloaded " \+ o\.name/);
});

test("documents: download/delete/upload handlers catch and surface errors", () => {
  const catches = documentsFn.match(/\} catch \(/g) || [];
  assert.ok(catches.length >= 3, `expected >=3 catch blocks, got ${catches.length}`);
  assert.match(documentsFn, /note\(status, "Could not upload " \+ f\.name/);
  assert.match(documentsFn, /note\(status, "Could not download " \+ o\.name/);
});

test("documents: delete/upload success survives the re-render via one-shot flash", () => {
  // render() clears #app synchronously, so note() before render() is unseen.
  assert.match(index, /let documentsFlash = "";/);
  assert.match(documentsFn, /text: documentsFlash/);
  assert.match(documentsFn, /documentsFlash = "Uploaded " \+ f\.name/);
  assert.doesNotMatch(documentsFn, /note\(status, "(Deleted|Uploaded) "/);
});
