// Guards the live GitHub Pages site.
//
// The published site is served straight from `docs/` on `main` with no build
// step, so a broken relative link or an orphaned page ships to the public URL
// the moment it is pushed. These checks read the real HTML files and fail on
// the two things a visitor would actually hit:
//
//   1. a relative link whose target file does not exist (404 on click), and
//   2. a page that exists but cannot be reached by following links from
//      index.html (published, but invisible).
//
// What this proves: the internal navigation of `docs/` is intact.
// What it cannot prove: that the deployed site matches the repo (that is the
// Pages deployment's job), or that external destinations still resolve.

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const docsDir = fileURLToPath(new URL("../docs/", import.meta.url));

const pages = readdirSync(docsDir)
  .filter((name) => name.endsWith(".html"))
  .sort();

const isRelativeTarget = (href) =>
  !/^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(href);

/** Relative .html targets a page points at, with query/hash stripped. */
function relativeTargets(page) {
  const html = readFileSync(join(docsDir, page), "utf8");
  const targets = new Set();
  for (const match of html.matchAll(/href\s*=\s*"([^"]*)"/gi)) {
    const href = match[1].trim();
    if (!href || !isRelativeTarget(href)) continue;
    const path = href.split("#")[0].split("?")[0];
    if (path) targets.add(path);
  }
  return targets;
}

test("docs: the published site has at least the entry page", () => {
  assert.ok(pages.includes("index.html"), "docs/index.html must exist");
});

test("docs: every relative link resolves to a file that exists", () => {
  const broken = [];
  for (const page of pages) {
    for (const target of relativeTargets(page)) {
      if (!existsSync(join(docsDir, target))) {
        broken.push(`${page} -> ${target}`);
      }
    }
  }
  assert.deepEqual(broken, [], `broken relative links:\n${broken.join("\n")}`);
});

test("docs: every page is reachable from index.html", () => {
  const reachable = new Set();
  const queue = ["index.html"];
  while (queue.length > 0) {
    const page = queue.pop();
    if (reachable.has(page) || !pages.includes(page)) continue;
    reachable.add(page);
    for (const target of relativeTargets(page)) {
      if (!reachable.has(target)) queue.push(target);
    }
  }
  const orphans = pages.filter((page) => !reachable.has(page));
  assert.deepEqual(orphans, [], `unreachable pages: ${orphans.join(", ")}`);
});

test("docs: every page declares a title and a mobile viewport", () => {
  for (const page of pages) {
    const html = readFileSync(join(docsDir, page), "utf8");
    assert.match(html, /<title>[^<]+<\/title>/i, `${page} has no <title>`);
    assert.match(
      html,
      /<meta\s+name="viewport"[^>]*>/i,
      `${page} has no viewport meta tag`,
    );
  }
});
