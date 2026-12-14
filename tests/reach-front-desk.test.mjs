// Regression guard for the REACH+DISCOVER unification (console only).
//
// REACH is the single front desk in the agent chat picker: pinned first (so
// it is the default selection) and labelled as the front desk. DISCOVER
// stays in the registry, annotated as the specialist behind REACH, and is
// not offered as a separate chat peer. No registry row, key, audit history
// or Worker behaviour changes — this is presentation/routing copy only.
//
// The helpers under test are extracted from the real docs/index.html (the
// published console), so renaming or bypassing them fails here.

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const html = readFileSync(
  fileURLToPath(new URL("../docs/index.html", import.meta.url)),
  "utf8",
);

function loadHelpers() {
  const match = html.match(
    /\/\* reach-front-desk:start \*\/([\s\S]*?)\/\* reach-front-desk:end \*\//,
  );
  assert.ok(match, "reach-front-desk helper block must exist in docs/index.html");
  return new Function(
    `${match[1]}\nreturn { normalizeAgentName, agentKey, REACH_CHAT_LABEL, DISCOVER_REGISTRY_LABEL, chatAgentLabel, registryAgentLabel, orderChatAgents };`,
  )();
}

const { agentKey, REACH_CHAT_LABEL, chatAgentLabel, registryAgentLabel, orderChatAgents } =
  loadHelpers();

const agent = (id, name, system_prompt = "prompt", role = undefined) => ({ id, name, system_prompt, role });

// Live registry shape (verified 2026-12-13): name is display text, the
// bare codename lives in role. PR #10 matched name whole, so label, pin
// and DISCOVER filter were silent no-ops in the signed-in picker while
// bare-name fixtures passed. These fixtures are the live shape.
const live = (id, name, role, system_prompt = "prompt") => ({ id, name, role, system_prompt });
const LIVE_REACH = live("reach", "REACH — IFund Front Door Agent", "reach");
const LIVE_DISCOVER = live("discover", "DISCOVER — IFund Discovery Agent", "discover");
const LIVE_ECHO = live("echo", "ECHO — IFund Communications Agent", "echo");
const LIVE_FORGE = live("forge", "FORGE — IFund Growth Agent", "forge");

test("reach: front-desk label is exact and name-normalized", () => {
  assert.equal(
    REACH_CHAT_LABEL,
    "REACH — Front desk: outreach, connections & discovery",
  );
  assert.equal(chatAgentLabel(agent("r", "REACH")), REACH_CHAT_LABEL);
  assert.equal(chatAgentLabel(agent("r", " reach ")), REACH_CHAT_LABEL);
  assert.equal(chatAgentLabel(agent("e", "ECHO")), "ECHO");
});

test("reach: pinned first in the chat picker regardless of registry order", () => {
  const ordered = orderChatAgents([
    agent("discover", "DISCOVER"),
    agent("echo", "ECHO"),
    agent("reach", "Reach"),
    agent("forge", "FORGE"),
  ]);
  // First entry is what agents() selects by default (chatAgents[0]).
  assert.deepEqual(
    ordered.map((a) => a.id),
    ["reach", "echo", "forge"],
  );
});

test("discover: excluded from peer chat options, however cased", () => {
  for (const name of ["DISCOVER", "Discover", " discover "]) {
    const ordered = orderChatAgents([agent("d", name), agent("r", "REACH")]);
    assert.deepEqual(
      ordered.map((a) => a.id),
      ["r"],
      `${JSON.stringify(name)} must not be a chat peer`,
    );
  }
  // Even alone, DISCOVER does not become a chat peer.
  assert.deepEqual(orderChatAgents([agent("d", "DISCOVER")]), []);
});

test("discover: still annotated in the registry as the specialist behind REACH", () => {
  assert.equal(
    registryAgentLabel(agent("d", "DISCOVER")),
    "DISCOVER — specialist behind REACH",
  );
  assert.equal(
    registryAgentLabel(agent("d", " discover ")),
    "DISCOVER — specialist behind REACH",
  );
  assert.equal(registryAgentLabel(agent("r", "REACH")), "REACH");
  assert.match(
    html,
    /DISCOVER is the specialist behind REACH — it stays in this registry with its own row, key and audit history, and is not offered as a separate chat peer\./,
  );
});

test("reach: agents without chat configuration stay out of the picker", () => {
  const ordered = orderChatAgents([
    agent("reach", "REACH", null),
    agent("echo", "ECHO"),
  ]);
  assert.deepEqual(
    ordered.map((a) => a.id),
    ["echo"],
  );
  assert.deepEqual(orderChatAgents(null), []);
  assert.deepEqual(orderChatAgents(undefined), []);
});

test("console: picker is built from the ordered, labelled chat agents", () => {
  assert.match(html, /const chatAgents = orderChatAgents\(data\);/);
  assert.match(html, /text: chatAgentLabel\(a\)/);
  assert.match(html, /registryAgentLabel\(a\)/);
  // Default selection remains the first picker entry (now REACH).
  assert.match(html, /chatState\.agentId = chatAgents\[0\]\.id;/);
});

test("live registry shape: role keys identity, display name never matched whole", () => {
  assert.equal(agentKey(LIVE_REACH), "REACH");
  assert.equal(agentKey(LIVE_DISCOVER), "DISCOVER");
  assert.equal(chatAgentLabel(LIVE_REACH), REACH_CHAT_LABEL);
  assert.equal(chatAgentLabel(LIVE_ECHO), "ECHO — IFund Communications Agent");
  assert.equal(registryAgentLabel(LIVE_DISCOVER), "DISCOVER — specialist behind REACH");
  assert.equal(registryAgentLabel(LIVE_REACH), "REACH — IFund Front Door Agent");
});

test("live registry shape: REACH pinned first/default, DISCOVER not a peer", () => {
  // Registry order is alphabetical (sort_order all 0): DISCOVER first.
  const ordered = orderChatAgents([LIVE_DISCOVER, LIVE_ECHO, LIVE_FORGE, LIVE_REACH]);
  assert.deepEqual(ordered.map((a) => a.id), ["reach", "echo", "forge"]);
  assert.equal(chatAgentLabel(ordered[0]), REACH_CHAT_LABEL);
});

test("identity: role wins over a misleading display name", () => {
  const renamed = live("x", "Front Desk — renamed", "reach");
  assert.equal(chatAgentLabel(renamed), REACH_CHAT_LABEL);
  const impostor = live("y", "REACH — IFund Front Door Agent", "echo");
  assert.equal(chatAgentLabel(impostor), "REACH — IFund Front Door Agent");
});

test("identity: OUTREACH is not REACH (no substring matching)", () => {
  const outreach = live("o", "OUTREACH — Something", "outreach");
  assert.equal(agentKey(outreach), "OUTREACH");
  assert.equal(chatAgentLabel(outreach), "OUTREACH — Something");
  const ordered = orderChatAgents([outreach, LIVE_ECHO]);
  assert.deepEqual(ordered.map((a) => a.id), ["o", "echo"]);
});

test("identity: missing role falls back to the name's leading token", () => {
  assert.equal(agentKey(agent("r", "REACH — IFund Front Door Agent", "prompt", null)), "REACH");
  assert.equal(agentKey(agent("d", " discover ", "prompt", null)), "DISCOVER");
  assert.equal(chatAgentLabel(agent("r", "REACH — IFund Front Door Agent", "prompt", null)), REACH_CHAT_LABEL);
});

test("reach: chat-off agents (is_active false) stay out of the picker", () => {
  const off = { ...live("off", "ECHO — IFund Communications Agent", "echo"), is_active: false };
  const on = { ...LIVE_ECHO, is_active: true };
  const legacy = live("legacy", "FORGE — IFund Growth Agent", "forge"); // no is_active field
  const ordered = orderChatAgents([off, on, legacy, LIVE_REACH]);
  assert.deepEqual(ordered.map((a) => a.id), ["reach", "echo", "legacy"]);
});
