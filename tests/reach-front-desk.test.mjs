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
    `${match[1]}\nreturn { normalizeAgentName, REACH_CHAT_LABEL, DISCOVER_REGISTRY_LABEL, chatAgentLabel, registryAgentLabel, orderChatAgents };`,
  )();
}

const { REACH_CHAT_LABEL, chatAgentLabel, registryAgentLabel, orderChatAgents } =
  loadHelpers();

const agent = (id, name, system_prompt = "prompt") => ({ id, name, system_prompt });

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
