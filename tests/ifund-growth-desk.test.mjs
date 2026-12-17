import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { actAs, freshDb, isRejected, loadPGlite, rehearseMigrations } from "./helpers/pglite.mjs";
import { GROWTH_DESKS, publicSourceUrl } from "../docs/ifund-growth.mjs";

const PGlite = await loadPGlite();
const owner = "a1111111-1111-4111-8111-111111111111";
const admin = "b2222222-2222-4222-8222-222222222222";
const contributor = "c3333333-3333-4333-8333-333333333333";

test("growth desk uses the real Funding and Marketing entry points and does not link unsafe URLs", () => {
  const html = readFileSync(new URL("../docs/index.html", import.meta.url), "utf8");
  assert.match(html, /\["marketing", "IFund Marketing"\]/);
  assert.match(html, /renderApplications\(applications/);
  assert.equal(GROWTH_DESKS.funding.topic, "ifund-funding-scout");
  assert.equal(GROWTH_DESKS.marketing.topic, "ifund-marketing-progress");
  assert.equal(publicSourceUrl("https://example.org/program"), "https://example.org/program");
  assert.equal(publicSourceUrl("https://private:secret@example.org/"), null);
  assert.equal(publicSourceUrl("javascript:alert(1)"), null);
  assert.equal(publicSourceUrl("http://example.org"), null);
});

test("owner-private filing saves sources atomically, isolates marketing and funding, and preserves ordinary vault records",
  { skip: !PGlite }, async (t) => {
    const db = await freshDb(PGlite);
    t.after(() => db.close());
    // Supabase Auth exposes auth.uid() to authenticated role.
    await db.exec("grant usage on schema auth to authenticated;");
    const runs = await rehearseMigrations(db);
    assert.deepEqual(runs.filter(r => !r.ok), []);
    await db.exec(`
      insert into auth.users (id, email) values
        ('${owner}', 'owner@example.org'), ('${admin}', 'admin@example.org'),
        ('${contributor}', 'contributor@example.org');
      insert into public.executive_memberships (user_id, role, active) values
        ('${owner}', 'owner', true), ('${admin}', 'admin', true), ('${contributor}', 'researcher', true);
      insert into executive.research_entries (title, owner_id) values ('Ordinary vault item', '${owner}');
    `);
    const registry = (await db.query("select status, api_key_hash, capabilities from executive.agents where role = 'ifund-marketing-research'")).rows[0];
    assert.deepEqual(registry, { status: "paused", api_key_hash: null, capabilities: { research_submission: true, ifund_marketing_only: true } });
    await actAs(db, "authenticated", owner);
    const insert = (topic) => db.query("select executive.record_ifund_growth_note($1, $2, $3, $4, $5) as id",
      [topic, "Private entry", "Finding", "Next action", "https://example.org/program"]);
    const { rows: [{ id }] } = await insert(GROWTH_DESKS.marketing.topic);
    await insert(GROWTH_DESKS.funding.topic);
    assert.equal((await db.query("select count(*)::int as n from executive.research_sources")).rows[0].n, 2);
    assert.ok(await isRejected(db, "select executive.record_ifund_growth_note('ifund-funding-scout','T','S',null,'https://secret@example.org/')"));
    assert.equal((await db.query("select count(*)::int as n from executive.research_entries")).rows[0].n, 3);
    for (const uid of [admin, contributor]) {
      await actAs(db, "authenticated", uid);
      assert.deepEqual((await db.query("select title from executive.research_entries")).rows, [{ title: "Ordinary vault item" }]);
      assert.deepEqual((await db.query("select title from executive.research_sources")).rows, []);
      assert.ok(await isRejected(db, `insert into executive.research_sources (entry_id,owner_id,title) values ('${id}','${uid}','No')`));
    }
    assert.ok(await isRejected(db, "select executive.record_ifund_growth_note('ifund-funding-scout','T','S',null,null)"));
    await actAs(db, "anon");
    assert.ok(await isRejected(db, "select title from executive.research_entries"));
    await actAs(db, "postgres");
    assert.ok(await isRejected(db, "insert into executive.research_entries (topic,title) values ('ifund-marketing-progress','No owner')"));
  });
