// Migration rehearsal: the full manifest from supabase/MIGRATIONS.md,
// applied in order to a fresh Postgres (PGlite), plus behavioral checks
// on the Veritas Nexus tables and RLS.
//
// Run with `npm test`. Requires the @electric-sql/pglite devDependency;
// when it is not installed the rehearsal tests are skipped, never
// silently passed.
//
// What this proves: migration syntax/order, table/column shape, RLS
// enablement, policies, and privilege behavior under simulated
// PostgREST roles. What it cannot prove: hosted Supabase behavior
// (real Auth JWTs, PostgREST, the live project's current state).

import test from "node:test";
import assert from "node:assert/strict";
import {
  MIGRATION_MANIFEST,
  freshDb,
  actAs,
  rehearseMigrations,
  isRejected,
  loadPGlite,
} from "./helpers/pglite.mjs";

const PGlite = await loadPGlite();
const skip = PGlite ? false : "@electric-sql/pglite is not installed";

const DOMAIN_TABLES = [
  "research_entries",
  "research_sources",
  "verifications",
  "review_schedules",
  "award_categories",
  "judging_criteria",
  "submissions",
  "judgments",
  "criteria_change_requests",
  "certified_records",
];

const OWNER = "11111111-1111-4111-8111-111111111111";
const RESEARCHER = "22222222-2222-4222-8222-222222222222";
const OUTSIDER = "33333333-3333-4333-8333-333333333333";

async function rehearsedDb() {
  const db = await freshDb(PGlite);
  const results = await rehearseMigrations(db);
  const failed = results.find((r) => !r.ok);
  assert.equal(
    failed,
    undefined,
    failed ? `${failed.file}: ${failed.error}` : "",
  );
  return db;
}

test("migration manifest applies cleanly in order", { skip }, async (t) => {
  const db = await freshDb(PGlite);
  t.after(() => db.close());
  const results = await rehearseMigrations(db);
  assert.equal(
    results.length,
    MIGRATION_MANIFEST.length,
    `chain stopped early: ${JSON.stringify(results.at(-1))}`,
  );
  for (const r of results) {
    assert.ok(r.ok, `${r.file}: ${r.error}`);
  }
});

test(
  "veritas domain tables exist with RLS enabled and policies",
  { skip },
  async (t) => {
    const db = await rehearsedDb();
    t.after(() => db.close());
    const { rows } = await db.query(
      `select c.relname as table_name, c.relrowsecurity as rls,
              (select count(*) from pg_policies p
                where p.schemaname = 'executive' and p.tablename = c.relname) as policies
         from pg_class c
         join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'executive' and c.relkind = 'r'
          and c.relname = any($1)`,
      [DOMAIN_TABLES],
    );
    assert.equal(rows.length, DOMAIN_TABLES.length, "all 10 domain tables exist");
    for (const row of rows) {
      assert.equal(row.rls, true, `${row.table_name}: RLS enabled`);
      assert.ok(row.policies >= 1, `${row.table_name}: at least one policy`);
    }
  },
);

test(
  "agents registry stores key hash + hint, never a plaintext key column",
  { skip },
  async (t) => {
    const db = await rehearsedDb();
    t.after(() => db.close());
    const { rows } = await db.query(
      `select column_name from information_schema.columns
        where table_schema = 'executive' and table_name = 'agents'`,
    );
    const columns = new Set(rows.map((r) => r.column_name));
    for (const expected of [
      // registry columns added by 20261127_veritas_agents_registry.sql
      "purpose",
      "runtime",
      "api_key_hash",
      "api_key_hint",
      "last_submission_at",
      "submission_count",
      "notes",
      // chat-configuration columns from the same migration
      "description",
      "icon",
      "category",
      "system_prompt",
      "tools",
      "model",
      "temperature",
      "max_tokens",
      "max_messages",
      "sort_order",
      "requires_user_context",
      "is_active",
    ]) {
      assert.ok(columns.has(expected), `agents.${expected} exists`);
    }
    assert.ok(
      !columns.has("api_key"),
      "agents.api_key must not exist: only the SHA-256 hash + hint are stored",
    );
  },
);

test(
  "michelle rogers agent is registered without key material; research source_url dedupe is database-backed",
  { skip },
  async (t) => {
    const db = await rehearsedDb();
    t.after(() => db.close());

    const { rows } = await db.query(
      `select name, role, host, status, category, api_key_hash, api_key_hint
         from executive.agents
        where name = 'Michelle Rogers — Executive Agent'`,
    );
    assert.equal(rows.length, 1, "exactly one Michelle Rogers — Executive Agent row");
    const agent = rows[0];
    assert.equal(agent.role, "executive");
    assert.equal(agent.host, "cloudflare");
    assert.equal(agent.status, "active");
    assert.equal(agent.category, "executive");
    // No key material in source: the hash is set at activation, out of band.
    assert.equal(agent.api_key_hash, null);
    assert.equal(agent.api_key_hint, null);

    // The partial unique index makes the knowledge endpoint's
    // dedupe-by-source_url rule a database guarantee for filed sources…
    await actAs(db, "postgres");
    await db.exec(`
      insert into public.executive_research (title, kind, source_url)
      values ('First filing', 'source', 'https://example.com/course');
    `);
    assert.ok(
      await isRejected(
        db,
        `insert into public.executive_research (title, kind, source_url)
         values ('Duplicate filing', 'source', 'https://example.com/course')`,
      ),
      "a second research row with the same source_url is rejected",
    );
    // …while rows without a source_url stay unrestricted.
    await db.exec(`
      insert into public.executive_research (title, kind, source_url)
      values ('Sourceless note A', 'reference', null),
             ('Sourceless note B', 'reference', null);
    `);
  },
);

test("veritas RLS behavior: member, board, outsider, anonymous", { skip }, async (t) => {
  const db = await rehearsedDb();
  t.after(() => db.close());

  // Seed users and memberships as the privileged server role.
  await actAs(db, "postgres");
  await db.exec(`
    insert into auth.users (id, email) values
      ('${OWNER}', 'owner@example.com'),
      ('${RESEARCHER}', 'researcher@example.com'),
      ('${OUTSIDER}', 'outsider@example.com');
    insert into public.executive_memberships (user_id, role, active) values
      ('${OWNER}', 'owner', true),
      ('${RESEARCHER}', 'researcher', true);
  `);

  // A member (researcher) files a research entry under their own id...
  await actAs(db, "authenticated", RESEARCHER);
  await db.exec(`
    insert into executive.research_entries (title, summary, owner_id)
    values ('Rehearsal entry', 'A claim under verification', '${RESEARCHER}');
  `);
  // ...and reads it back.
  let { rows } = await db.query("select title from executive.research_entries");
  assert.equal(rows.length, 1);
  assert.equal(rows[0].title, "Rehearsal entry");

  // ...but cannot file an entry under someone else's id.
  assert.ok(
    await isRejected(
      db,
      `insert into executive.research_entries (title, owner_id)
       values ('Forged entry', '${OWNER}')`,
    ),
    "researcher cannot insert an entry owned by someone else",
  );

  // An authenticated outsider (no membership) can neither file nor read.
  await actAs(db, "authenticated", OUTSIDER);
  assert.ok(
    await isRejected(
      db,
      `insert into executive.research_entries (title, owner_id)
       values ('Outsider entry', '${OUTSIDER}')`,
    ),
    "outsider cannot insert a research entry",
  );
  ({ rows } = await db.query("select id from executive.research_entries"));
  assert.equal(rows.length, 0, "outsider cannot select member research entries");

  // Anonymous access is denied outright (no privileges on the tables).
  await actAs(db, "anon");
  assert.ok(
    await isRejected(db, "select id from executive.research_entries"),
    "anon cannot select research entries",
  );

  // Board flow: the owner (manage role) opens a category, a member
  // nominates a submission, and only the board can judge it.
  await actAs(db, "authenticated", OWNER);
  await db.exec(`
    insert into executive.award_categories (id, name, slug)
    values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Rehearsal Award', 'rehearsal-award');
  `);
  await actAs(db, "authenticated", RESEARCHER);
  await db.exec(`
    insert into executive.submissions (id, category_id, nominee_name)
    values ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
            'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Nominee');
  `);
  // Non-manage roles are rejected by the board-only tables, reads included.
  assert.ok(
    await isRejected(
      db,
      `insert into executive.judging_criteria (category_id, name)
       values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Smuggled criterion')`,
    ),
    "researcher cannot insert judging criteria",
  );
  assert.ok(
    await isRejected(
      db,
      `insert into executive.judgments (submission_id)
       values ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb')`,
    ),
    "researcher cannot insert a judgment",
  );
  ({ rows } = await db.query("select id from executive.judgments"));
  assert.equal(rows.length, 0, "researcher cannot select judgments");

  await actAs(db, "authenticated", OWNER);
  await db.exec(`
    insert into executive.judgments (submission_id, recommendation)
    values ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'shortlist');
  `);
  ({ rows } = await db.query("select recommendation from executive.judgments"));
  assert.equal(rows.length, 1);
  assert.equal(rows[0].recommendation, "shortlist");
});

test(
  "browser tables, skill registry, and agent flags land via the later migrations",
  { skip },
  async (t) => {
    const db = await rehearsedDb();
    t.after(() => db.close());
    await actAs(db, "postgres");

    // Steps 19-20: the browser-skill tables exist.
    let { rows } = await db.query(
      `select table_name from information_schema.tables
        where table_schema = 'executive'
          and table_name in ('browser_tasks', 'browser_usage_daily')`,
    );
    assert.deepEqual(
      rows.map((r) => r.table_name).sort(),
      ["browser_tasks", "browser_usage_daily"],
    );

    // Steps 21+25: all six skills are registered, enabled, and
    // point at their SKILL.md files. Browser (step 25) is a tool
    // skill: no filing department, no singular capability_flag.
    ({ rows } = await db.query(
      `select slug, enabled, storage_key, config->>'department' as department,
              config->>'capability_flag' as flag
         from public.executive_skills order by slug`,
    ));
    assert.deepEqual(
      rows.map((r) => [r.slug, r.enabled, r.department, r.flag]),
      [
        ["browser", true, null, null],
        ["business-law", true, "law", "business_law"],
        ["economics", true, "finance", "economics"],
        ["investing", true, "finance", "investing"],
        ["psychology", true, "psychology", "psychology"],
        ["social-engineering", true, "communications", "social_engineering"],
      ],
    );
    for (const row of rows) {
      assert.equal(
        row.storage_key,
        `executiveagent/skills/${row.slug}/SKILL.md`,
        `${row.slug}: storage_key is its repo path`,
      );
    }

    // Step 21 also merges the five flags into the agent row without
    // dropping the filing flags from step 15, and step 16's chat
    // parameters are set. (Step 18's model correction is NOT asserted
    // here: it targets the live row by its UUID, so on a fresh rebuild
    // — where step 15 generates a new id — it matches nothing. That
    // id-targeting is a pre-existing limitation of the applied step-18
    // migration, which must never be edited; the Worker's own default
    // is covered by tests/phase2.test.mjs instead.)
    ({ rows } = await db.query(
      `select capabilities, temperature, max_tokens, is_active
         from executive.agents
        where name = 'Michelle Rogers — Executive Agent'`,
    ));
    assert.equal(rows.length, 1);
    assert.deepEqual(rows[0].capabilities, {
      knowledge_entry: true,
      research_submission: true,
      business_law: true,
      economics: true,
      investing: true,
      psychology: true,
      social_engineering: true,
      // Step 22 merges the Worker-enforced memory flag on top.
      memory: true,
      // Step 25 merges the Worker-enforced browser flags.
      browser_direct: true,
      browser_request: true,
      // Step 26 merges the Worker-enforced submissions flag.
      application_submissions: true,
    });
    assert.equal(Number(rows[0].temperature), 0.7);
    assert.equal(rows[0].max_tokens, 4096);
    assert.equal(rows[0].is_active, true);
  },
);

const ADMIN = "44444444-4444-4444-8444-444444444444";
const VIEWER = "55555555-5555-4555-8555-555555555555";

test(
  "agent memory entries: manage-only RLS, author rules, constraints, memory flag scope",
  { skip },
  async (t) => {
    const db = await rehearsedDb();
    t.after(() => db.close());

    // Seed users/memberships and a second, unflagged agent.
    await actAs(db, "postgres");
    await db.exec(`
      insert into auth.users (id, email) values
        ('${OWNER}', 'owner@example.com'),
        ('${ADMIN}', 'admin@example.com'),
        ('${RESEARCHER}', 'researcher@example.com'),
        ('${VIEWER}', 'viewer@example.com'),
        ('${OUTSIDER}', 'outsider@example.com');
      insert into public.executive_memberships (user_id, role, active) values
        ('${OWNER}', 'owner', true),
        ('${ADMIN}', 'admin', true),
        ('${RESEARCHER}', 'researcher', true),
        ('${VIEWER}', 'viewer', true);
      insert into executive.agents (name, host, capabilities)
      values ('Other Agent', 'cloudflare', '{}'::jsonb);
    `);

    // Step 22 flags ONLY the Michelle Rogers row.
    let { rows } = await db.query(
      `select name, capabilities->'memory' as memory
         from executive.agents order by name`,
    );
    assert.deepEqual(
      rows.map((r) => [r.name, r.memory]),
      [
        ["IFund Marketing Research", null],
        ["Michelle Rogers (Base44)", null],
        ["Michelle Rogers — Executive Agent", true],
        ["Other Agent", null],
      ],
      "capabilities.memory lands only on the Michelle Rogers agent",
    );
    ({ rows } = await db.query(
      `select id from executive.agents
        where name = 'Michelle Rogers — Executive Agent'`,
    ));
    const agentId = rows[0].id;

    // RLS on, policies present, no anon privilege.
    ({ rows } = await db.query(
      `select c.relrowsecurity as rls,
              (select count(*) from pg_policies p
                where p.schemaname = 'executive'
                  and p.tablename = 'agent_memory_entries') as policies,
              has_table_privilege('anon', 'executive.agent_memory_entries', 'select') as anon_select,
              has_table_privilege('authenticated', 'executive.agent_memory_entries', 'insert') as auth_insert,
              has_table_privilege('service_role', 'executive.agent_memory_entries', 'delete') as service_delete
         from pg_class c
         join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'executive' and c.relname = 'agent_memory_entries'`,
    ));
    assert.equal(rows[0].rls, true, "RLS enabled");
    assert.equal(Number(rows[0].policies), 5, "select/insert/update/delete + service_all");
    assert.equal(rows[0].anon_select, false, "anon holds no privilege");
    assert.equal(rows[0].auth_insert, true);
    assert.equal(rows[0].service_delete, true);

    // Owner CRUD through the deck shape.
    await actAs(db, "authenticated", OWNER);
    await db.exec(`
      insert into executive.agent_memory_entries
        (kind, title, detail, source, created_by, created_via)
      values ('decision', 'Launch freeze starts 7 Nov', 'Fixes only after.', 'Mikki',
              '${OWNER}', 'owner_deck');
    `);
    ({ rows } = await db.query(
      "select id, kind, title from executive.agent_memory_entries",
    ));
    assert.equal(rows.length, 1);
    const entryId = rows[0].id;
    await db.exec(`
      update executive.agent_memory_entries
         set title = 'Launch freeze starts 8 Nov', updated_at = now()
       where id = '${entryId}';
    `);
    ({ rows } = await db.query(
      "select title from executive.agent_memory_entries",
    ));
    assert.equal(rows[0].title, "Launch freeze starts 8 Nov");

    // Admin (manage) can read too.
    await actAs(db, "authenticated", ADMIN);
    ({ rows } = await db.query("select id from executive.agent_memory_entries"));
    assert.equal(rows.length, 1, "admin reads the deck");

    // Deck insert rules: no filing under another user, no forging an
    // agent-authored row, no agent_mcp via a member JWT.
    await actAs(db, "authenticated", OWNER);
    for (const [label, sql] of [
      ["another user", `insert into executive.agent_memory_entries
          (kind, title, created_by, created_via)
        values ('fact', 'Forged', '${ADMIN}', 'owner_deck')`],
      ["agent author", `insert into executive.agent_memory_entries
          (kind, title, created_by_agent_id, created_via)
        values ('fact', 'Forged', '${agentId}', 'agent_mcp')`],
      ["agent_mcp via JWT", `insert into executive.agent_memory_entries
          (kind, title, created_by, created_via)
        values ('fact', 'Forged', '${OWNER}', 'agent_mcp')`],
    ]) {
      assert.ok(await isRejected(db, sql), `owner cannot insert as ${label}`);
    }

    // Researcher / viewer / outsider: no read, no write (manage-only,
    // narrower than the knowledge base's member read).
    for (const [label, uid] of [
      ["researcher", RESEARCHER],
      ["viewer", VIEWER],
      ["outsider", OUTSIDER],
    ]) {
      await actAs(db, "authenticated", uid);
      ({ rows } = await db.query("select id from executive.agent_memory_entries"));
      assert.equal(rows.length, 0, `${label} cannot select memory entries`);
      assert.ok(
        await isRejected(
          db,
          `insert into executive.agent_memory_entries
             (kind, title, created_by, created_via)
           values ('fact', 'Smuggled', '${uid}', 'owner_deck')`,
        ),
        `${label} cannot insert a memory entry`,
      );
      // Update/delete match nothing under RLS rather than erroring.
      await db.exec(
        `update executive.agent_memory_entries set title = 'Hijacked' where id = '${entryId}'`,
      );
      await db.exec(
        `delete from executive.agent_memory_entries where id = '${entryId}'`,
      );
    }
    await actAs(db, "authenticated", OWNER);
    ({ rows } = await db.query("select title from executive.agent_memory_entries"));
    assert.deepEqual(
      rows.map((r) => r.title),
      ["Launch freeze starts 8 Nov"],
      "non-manage update/delete touched nothing",
    );

    // Anonymous is denied outright.
    await actAs(db, "anon");
    assert.ok(
      await isRejected(db, "select id from executive.agent_memory_entries"),
      "anon cannot select memory entries",
    );

    // Service role (the Worker's path) inserts agent-authored rows and
    // reads everything.
    await actAs(db, "service_role");
    await db.exec(`
      insert into executive.agent_memory_entries
        (kind, title, detail, created_by_agent_id, created_via)
      values ('number', 'Trial conversion is 8.4%', 'Up from 6.1%.',
              '${agentId}', 'agent_mcp');
    `);
    ({ rows } = await db.query(
      "select created_via from executive.agent_memory_entries order by created_at",
    ));
    assert.deepEqual(rows.map((r) => r.created_via), ["owner_deck", "agent_mcp"]);

    // Constraints reject malformed rows even for the service role.
    for (const [label, sql] of [
      ["bad kind", `insert into executive.agent_memory_entries
          (kind, title, created_by_agent_id, created_via)
        values ('rumor', 'Nope', '${agentId}', 'agent_mcp')`],
      ["empty title", `insert into executive.agent_memory_entries
          (kind, title, created_by_agent_id, created_via)
        values ('fact', '', '${agentId}', 'agent_mcp')`],
      ["overlong title", `insert into executive.agent_memory_entries
          (kind, title, created_by_agent_id, created_via)
        values ('fact', repeat('x', 301), '${agentId}', 'agent_mcp')`],
      ["overlong detail", `insert into executive.agent_memory_entries
          (kind, title, detail, created_by_agent_id, created_via)
        values ('fact', 'Ok', repeat('x', 5001), '${agentId}', 'agent_mcp')`],
      ["overlong source", `insert into executive.agent_memory_entries
          (kind, title, source, created_by_agent_id, created_via)
        values ('fact', 'Ok', repeat('x', 301), '${agentId}', 'agent_mcp')`],
      ["both authors", `insert into executive.agent_memory_entries
          (kind, title, created_by, created_by_agent_id, created_via)
        values ('fact', 'Ok', '${OWNER}', '${agentId}', 'owner_deck')`],
      ["no author", `insert into executive.agent_memory_entries
          (kind, title, created_via)
        values ('fact', 'Ok', 'owner_deck')`],
      ["bad created_via", `insert into executive.agent_memory_entries
          (kind, title, created_by, created_via)
        values ('fact', 'Ok', '${OWNER}', 'carrier_pigeon')`],
    ]) {
      assert.ok(await isRejected(db, sql), `constraint rejects ${label}`);
    }

    // Owner delete (single + clear-all shape) works.
    await actAs(db, "authenticated", OWNER);
    await db.exec(
      `delete from executive.agent_memory_entries where id = '${entryId}'`,
    );
    ({ rows } = await db.query("select id from executive.agent_memory_entries"));
    assert.equal(rows.length, 1, "single delete removed only its row");
    await db.exec(
      "delete from executive.agent_memory_entries where id is not null",
    );
    ({ rows } = await db.query("select id from executive.agent_memory_entries"));
    assert.equal(rows.length, 0, "clear-all empties the deck");
  },
);

test(
  "application submissions: manage-only RLS, slug/status constraints, flag scope",
  { skip },
  async (t) => {
    const db = await rehearsedDb();
    t.after(() => db.close());
    await actAs(db, "postgres");
    await db.exec(`
      insert into auth.users (id, email) values
        ('${OWNER}', 'owner@example.com'),
        ('${RESEARCHER}', 'researcher@example.com'),
        ('${OUTSIDER}', 'outsider@example.com');
      insert into public.executive_memberships (user_id, role, active) values
        ('${OWNER}', 'owner', true),
        ('${RESEARCHER}', 'researcher', true);
      insert into executive.agents (name, host, capabilities)
      values ('Other Agent', 'cloudflare', '{}'::jsonb);
    `);
    let { rows } = await db.query(
      `select name, capabilities->'application_submissions' as flag
         from executive.agents order by name`,
    );
    assert.deepEqual(
      rows.map((r) => [r.name, r.flag]),
      [
        ["IFund Marketing Research", null],
        ["Michelle Rogers (Base44)", null],
        ["Michelle Rogers — Executive Agent", true],
        ["Other Agent", null],
      ],
      "capabilities.application_submissions lands only on the Michelle Rogers agent",
    );
    ({ rows } = await db.query(
      `select c.relrowsecurity as rls,
              (select count(*) from pg_policies p
                where p.schemaname = 'executive'
                  and p.tablename = 'application_submissions') as policies,
              has_table_privilege('anon', 'executive.application_submissions', 'select') as anon_select,
              has_table_privilege('service_role', 'executive.application_submissions', 'insert') as service_insert
         from pg_class c
         join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'executive' and c.relname = 'application_submissions'`,
    ));
    assert.equal(rows[0].rls, true, "RLS enabled");
    assert.equal(Number(rows[0].policies), 5, "select/insert/update/delete + service_all");
    assert.equal(rows[0].anon_select, false, "anon holds no privilege");
    assert.equal(rows[0].service_insert, true);

    // Service role (Worker path) upserts by slug; packet > memory cap fits.
    await actAs(db, "service_role");
    await db.exec(`
      insert into executive.application_submissions
        (slug, program, status, fee_status, fee_amount, packet_content, created_via)
      values ('example-grant-2026', 'Example Grant', 'submitted', 'free', 0,
              repeat('x', 6000), 'agent_mcp')
      on conflict (slug) do update set status = excluded.status;
      insert into executive.application_submissions
        (slug, program, status, fee_status, created_via)
      values ('example-grant-2026', 'Example Grant', 'awarded', 'free', 'agent_mcp')
      on conflict (slug) do update set status = excluded.status;
    `);
    ({ rows } = await db.query(
      "select status, char_length(packet_content) as packet_chars from executive.application_submissions",
    ));
    assert.deepEqual(rows.map((r) => [r.status, Number(r.packet_chars)]), [["awarded", 6000]]);

    // Owner reads; researcher/outsider/anon cannot; member insert must
    // be owner_console, never a forged agent row.
    await actAs(db, "authenticated", OWNER);
    ({ rows } = await db.query("select slug from executive.application_submissions"));
    assert.equal(rows.length, 1, "owner reads submissions");
    assert.ok(await isRejected(db, `
      insert into executive.application_submissions (slug, program, created_via)
      values ('forged-2026', 'Forged', 'agent_mcp')`), "member cannot forge agent_mcp row");
    for (const uid of [RESEARCHER, OUTSIDER]) {
      await actAs(db, "authenticated", uid);
      ({ rows } = await db.query("select slug from executive.application_submissions"));
      assert.equal(rows.length, 0, "non-manage member cannot select submissions");
    }
    await actAs(db, "anon");
    assert.ok(await isRejected(db, "select slug from executive.application_submissions"),
      "anon cannot select submissions");

    // Constraints reject malformed rows even for the service role.
    await actAs(db, "service_role");
    for (const [label, sql] of [
      ["bad slug", `insert into executive.application_submissions (slug, program)
        values ('Bad Slug!', 'Nope')`],
      ["bad status", `insert into executive.application_submissions (slug, program, status)
        values ('ok-slug', 'Nope', 'pending')`],
      ["bad fee_status", `insert into executive.application_submissions (slug, program, fee_status)
        values ('ok-slug', 'Nope', 'paid-ish')`],
      ["negative fee", `insert into executive.application_submissions (slug, program, fee_amount)
        values ('ok-slug', 'Nope', -1)`],
      ["overlong packet", `insert into executive.application_submissions (slug, program, packet_content)
        values ('ok-slug', 'Nope', repeat('x', 120001))`],
    ]) {
      assert.ok(await isRejected(db, sql), `constraint rejects ${label}`);
    }
  },
);

test(
  "step 27: atomic browser-budget reserve/settle, counter, idempotency keys",
  { skip },
  async (t) => {
    const db = await rehearsedDb();
    t.after(() => db.close());

    // Reserve adds atomically and refuses past the cap.
    let { rows } = await db.query(
      "select * from executive.reserve_browser_budget(date '2026-12-16', 30, 480)");
    assert.deepEqual(rows, [{ reserved: true, browser_seconds: 30, calls: 1 }]);
    ({ rows } = await db.query(
      "select * from executive.reserve_browser_budget(date '2026-12-16', 30, 480)"));
    assert.deepEqual(rows, [{ reserved: true, browser_seconds: 60, calls: 2 }]);
    // Settle adjusts to actual elapsed (5s instead of the 30s reserve).
    ({ rows } = await db.query(
      "select * from executive.settle_browser_budget(date '2026-12-16', -25)"));
    assert.deepEqual(rows, [{ browser_seconds: 35, calls: 2 }]);
    // A reservation that would cross the cap is refused, total unchanged.
    await db.query(
      "update executive.browser_usage_daily set browser_seconds = 470 where usage_date = date '2026-12-16'");
    ({ rows } = await db.query(
      "select * from executive.reserve_browser_budget(date '2026-12-16', 30, 480)"));
    assert.deepEqual(rows, [{ reserved: false, browser_seconds: 470, calls: 2 }]);
    // Settle never goes below zero.
    ({ rows } = await db.query(
      "select * from executive.settle_browser_budget(date '2026-12-16', -9999)"));
    assert.equal(rows[0].browser_seconds, 0);

    // Only service_role may execute the RPCs.
    await actAs(db, "anon");
    assert.ok(await isRejected(db,
      "select * from executive.reserve_browser_budget(date '2026-12-16', 30, 480)"),
      "anon cannot reserve browser budget");
    await actAs(db, "authenticated", OWNER);
    assert.ok(await isRejected(db,
      "select executive.increment_agent_submissions(gen_random_uuid())"),
      "authenticated members cannot bump agent counters");
    await actAs(db, "postgres");

    // Counter increments atomically and returns the new value.
    const agent = (await db.query(
      "select id, submission_count from executive.agents where name like 'Michelle Rogers — Executive Agent'")).rows[0];
    ({ rows } = await db.query(
      "select executive.increment_agent_submissions($1) as n", [agent.id]));
    assert.equal(rows[0].n, agent.submission_count + 1);

    // Idempotency keys are unique per agent; NULL keys never conflict.
    await db.query(
      `insert into executive.research_entries (title, agent_id, idempotency_key)
       values ('one', $1, 'key-0001')`, [agent.id]);
    assert.ok(await isRejected(db,
      `insert into executive.research_entries (title, agent_id, idempotency_key)
       values ('dup', $1, 'key-0001')`.replace("$1", `'${agent.id}'`)),
      "duplicate (agent, idempotency_key) is rejected");
    await db.query(
      `insert into executive.research_entries (title, agent_id) values ('a', $1), ('b', $1)`,
      [agent.id]);
    await db.query(
      `insert into executive.knowledge (department, topic, title, summary, agent_id, idempotency_key)
       values ('technology', 't', 'k', 's', $1, 'key-0002')`, [agent.id]);
    assert.ok(await isRejected(db,
      `insert into executive.knowledge (department, topic, title, summary, agent_id, idempotency_key)
       values ('technology', 't', 'k2', 's', '${agent.id}', 'key-0002')`),
      "duplicate knowledge (agent, idempotency_key) is rejected");
  },
);
