// Skill registry tests: every skill in executiveagent/skills/ loads —
// frontmatter names it, the body is complete (no stub/placeholder
// language), it names only tools and endpoints the Worker actually has,
// and it is registered (skills index + registry migration + manifest).
//
// File-based only: no network, no secrets, no Worker import. The
// Worker-side half of the wiring (MCP initialize naming the five
// knowledge skills) is covered in tests/browser-skills.test.mjs.
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

const repoRoot = fileURLToPath(new URL("../", import.meta.url));
const skillsDir = `${repoRoot}executiveagent/skills/`;
const read = (relative) => readFileSync(`${repoRoot}${relative}`, "utf8");

const SKILLS = [
  { dir: "browser", flag: "browser_direct", department: null },
  { dir: "business-law", flag: "business_law", department: "law" },
  { dir: "economics", flag: "economics", department: "finance" },
  { dir: "investing", flag: "investing", department: "finance" },
  { dir: "psychology", flag: "psychology", department: "psychology" },
  { dir: "social-engineering", flag: "social_engineering", department: "communications" },
];

// Tools and endpoints the Worker actually implements (MCP_TOOLS and the
// REST routes in cloudflare/executive-agent-research.mjs). A skill may
// name these and nothing else as a capability.
const REAL_TOOLS = [
  "file_knowledge", "submit_research", "agent_chat", "verify_entry",
  "judge_submission", "list_knowledge", "list_documents",
  "browser_read", "browser_screenshot", "request_browser",
  "browser_task_status", "complete_browser_task",
  "add_memory_entry", "list_memory_entries", "search_memory_entries",
];

// Phrases from the old stubs that promised capabilities the Worker does
// not have. None may survive in any skill file.
const STUB_PHRASES = [
  "stub", "placeholder", "Future Integration",
  "OpenLaw", "LexNLP", "Crunchbase", "PitchBook",
  "psychometric librar", "Store user-specific profiles",
  "Store investment memos", "Store interaction scripts",
  "Hook into Supabase", "Connect to open",
  "Connect to public financing data",
];

function parseSkill(dir) {
  const text = read(`executiveagent/skills/${dir}/SKILL.md`);
  const match = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(text);
  assert.ok(match, `${dir}/SKILL.md has YAML frontmatter`);
  const front = Object.fromEntries(
    match[1].split("\n").map((line) => {
      const i = line.indexOf(":");
      return [line.slice(0, i).trim(), line.slice(i + 1).trim()];
    }),
  );
  return { text, front, body: match[2] };
}

test("every skill directory has a complete SKILL.md with matching frontmatter", () => {
  const dirs = readdirSync(skillsDir, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();
  assert.deepEqual(dirs, SKILLS.map((s) => s.dir).sort(), "exactly the six expected skill directories");
  for (const { dir } of SKILLS) {
    const { front, body } = parseSkill(dir);
    assert.equal(front.name, dir, `${dir}: frontmatter name matches its directory`);
    assert.ok(front.description && front.description.length >= 20, `${dir}: frontmatter description is substantive`);
    assert.ok(body.length > 1500, `${dir}: body is complete, not a stub (${body.length} chars)`);
  }
});

test("no skill file carries stub language or promises an invented capability", () => {
  for (const { dir } of SKILLS) {
    const { text } = parseSkill(dir);
    for (const phrase of STUB_PHRASES) {
      assert.ok(!text.toLowerCase().includes(phrase.toLowerCase()), `${dir}: must not contain ${JSON.stringify(phrase)}`);
    }
    assert.ok(!/\bTODO\b|\bFIXME\b/.test(text), `${dir}: no TODO/FIXME markers`);
  }
});

test("knowledge skills name only real tools and routes, and their filing department", () => {
  for (const { dir, department } of SKILLS.filter((s) => s.department)) {
    const { text } = parseSkill(dir);
    assert.ok(text.includes("file_knowledge"), `${dir}: files through file_knowledge`);
    assert.ok(text.includes("submit_research"), `${dir}: files through submit_research`);
    assert.ok(text.includes("source-checked"), `${dir}: states the source-checked honesty rule`);
    assert.ok(text.includes(`department \`${department}\``), `${dir}: files under department ${department}`);
    // Any backticked snake_case token (tool-like) must be a real Worker
    // tool or a capability flag — never an invented tool.
    const flags = SKILLS.map((s) => s.flag).concat([
      "browser_direct", "browser_request", "knowledge_entry", "research_submission",
    ]);
    const tokens = [...text.matchAll(/`([a-z][a-z0-9_]*_[a-z0-9_]+)`/g)].map((m) => m[1]);
    for (const token of new Set(tokens)) {
      assert.ok(
        REAL_TOOLS.includes(token) || flags.includes(token),
        `${dir}: ${JSON.stringify(token)} is not a real Worker tool or capability flag`,
      );
    }
  }
});

test("each skill states its limits in its own words", () => {
  const { text: law } = parseSkill("business-law");
  assert.match(law, /not legal advice/i);
  assert.match(law, /No binding instruments/);
  const { text: investing } = parseSkill("investing");
  assert.match(investing, /not investment advice/i);
  assert.match(investing, /No trades/);
  const { text: psych } = parseSkill("psychology");
  assert.match(psych, /No diagnosis/);
  assert.match(psych, /never as diagnosis/i);
  const { text: se } = parseSkill("social-engineering");
  assert.match(se, /No deception, ever/);
  assert.match(se, /pretexting/);
  assert.match(se, /refused/);
  const { text: econ } = parseSkill("economics");
  assert.match(econ, /No invented statistics/);
  assert.match(econ, /No forecast presented as fact/);
});

test("the skills index lists all six skills as live with their capability flags", () => {
  const index = read("executiveagent/skills/README.md");
  for (const { dir, flag } of SKILLS) {
    assert.ok(index.includes(`${dir}/SKILL.md`), `index lists ${dir}`);
    assert.ok(index.includes(`\`${flag}\``), `index records flag ${flag}`);
  }
  assert.ok(index.includes("Live"), "index marks the skills live");
  assert.ok(index.includes("no Worker tools of their own") || index.includes("knowledge"), "index explains the tool/knowledge split");
});

test("the registry migration registers all five knowledge skills and flags the agent", () => {
  const migration = read("supabase/migrations/20261201_register_executive_agent_skills.sql");
  assert.ok(migration.includes("Source-only: NOT applied"), "registry migration is source-only, not applied live");
  for (const { dir, flag } of SKILLS.filter((s) => s.department)) {
    assert.ok(migration.includes(`('${dir}'`), `migration registers ${dir}`);
    assert.ok(migration.includes(`"${flag}": true`), `migration flags ${flag}`);
    assert.ok(migration.includes(`'executiveagent/skills/${dir}/SKILL.md'`), `migration storage_key points at ${dir}/SKILL.md`);
  }
  assert.ok(migration.includes("public.executive_skills"), "migration writes public.executive_skills");
  assert.ok(migration.includes("on conflict (slug)"), "migration is re-runnable");
  assert.ok(!migration.includes("('browser'"), "no browser skill row is registered here (its flags are Worker-enforced and predate this registry)");
  const manifest = read("supabase/MIGRATIONS.md");
  assert.ok(manifest.includes("20261201_register_executive_agent_skills.sql"), "MIGRATIONS.md has the skills entry");
  assert.ok(existsSync(`${repoRoot}supabase/migrations/20261201_register_executive_agent_skills.sql`), "migration file exists");
});

test("the browser skill is registered as the sixth registry row (step 25)", () => {
  const migration = read("supabase/migrations/20261215_register_browser_skill.sql");
  assert.ok(migration.includes("('browser'"), "migration registers browser");
  assert.ok(migration.includes("'executiveagent/skills/browser/SKILL.md'"), "migration storage_key points at browser/SKILL.md");
  assert.ok(migration.includes('"browser_direct": true'), "migration flags browser_direct");
  assert.ok(migration.includes('"browser_request": true'), "migration flags browser_request");
  assert.ok(migration.includes("on conflict (slug)"), "migration is re-runnable");
  const manifest = read("supabase/MIGRATIONS.md");
  assert.ok(manifest.includes("20261215_register_browser_skill.sql"), "MIGRATIONS.md has the browser-skill entry");
  assert.ok(existsSync(`${repoRoot}supabase/migrations/20261215_register_browser_skill.sql`), "migration file exists");
});
