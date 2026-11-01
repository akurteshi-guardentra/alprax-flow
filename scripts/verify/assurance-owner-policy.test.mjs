import { before, after, beforeEach, afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
// In-memory database only: no application imports, connection strings or network.
const overlay = await readFile(new URL('./fixtures/assurance-owner-policy.sql', import.meta.url), 'utf8');
let db;
before(async () => { db = new PGlite(); });
after(async () => { await db?.close(); });
beforeEach(async () => {
  await db.exec(`BEGIN;
    CREATE ROLE fixture_authenticated NOLOGIN;
    CREATE ROLE fixture_anon NOLOGIN;
    CREATE ROLE fixture_service NOLOGIN BYPASSRLS;
    CREATE SCHEMA assurance_fixture;
    GRANT USAGE ON SCHEMA assurance_fixture TO fixture_authenticated,fixture_anon,fixture_service;
    CREATE TABLE assurance_fixture.sensitive_records(id text PRIMARY KEY, owner_id text NOT NULL, value text);
    CREATE TABLE assurance_fixture.denied_financial(LIKE assurance_fixture.sensitive_records INCLUDING ALL);
    ALTER TABLE assurance_fixture.sensitive_records ENABLE ROW LEVEL SECURITY;
    ALTER TABLE assurance_fixture.denied_financial ENABLE ROW LEVEL SECURITY;
    GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA assurance_fixture TO fixture_authenticated,fixture_anon,fixture_service;
    CREATE POLICY owner_allow ON assurance_fixture.sensitive_records FOR ALL TO fixture_authenticated
      USING(owner_id=current_setting('fixture.owner',true)) WITH CHECK(owner_id=current_setting('fixture.owner',true));
    CREATE POLICY permissive_admin ON assurance_fixture.sensitive_records FOR ALL TO fixture_authenticated USING(true) WITH CHECK(true);
    CREATE POLICY existing_read ON assurance_fixture.denied_financial FOR SELECT TO fixture_authenticated USING(true);
    CREATE POLICY permissive_admin ON assurance_fixture.denied_financial FOR ALL TO fixture_authenticated USING(true) WITH CHECK(true);
    CREATE POLICY deny_insert ON assurance_fixture.denied_financial AS RESTRICTIVE FOR INSERT TO fixture_authenticated WITH CHECK(false);
    CREATE POLICY deny_update ON assurance_fixture.denied_financial AS RESTRICTIVE FOR UPDATE TO fixture_authenticated USING(false) WITH CHECK(false);
    CREATE POLICY deny_delete ON assurance_fixture.denied_financial AS RESTRICTIVE FOR DELETE TO fixture_authenticated USING(false);
    INSERT INTO assurance_fixture.sensitive_records VALUES('a','A','original'),('b','B','original');
    INSERT INTO assurance_fixture.denied_financial VALUES('a','A','original'),('b','B','original');
  `);
});
afterEach(async () => { await db.exec('ROLLBACK'); });
async function asOwner(aal = 'aal2', owner = 'A', role = 'fixture_authenticated') {
  assert.ok(['fixture_authenticated','fixture_anon','fixture_service'].includes(role));
  await db.exec(`SET LOCAL ROLE ${role}`);
  await db.query("SELECT set_config('fixture.owner',$1,true),set_config('fixture.aal',$2,true)", [owner, aal]);
}
async function rows(table = 'sensitive_records') {
  assert.ok(['sensitive_records','denied_financial'].includes(table));
  return (await db.query(`SELECT id FROM assurance_fixture.${table} ORDER BY id`)).rows;
}
async function rejectsStatement(sql) {
  await db.exec('SAVEPOINT rejected');
  await assert.rejects(db.exec(sql));
  await db.exec('ROLLBACK TO SAVEPOINT rejected; RELEASE SAVEPOINT rejected');
}
async function policyCount() { return (await db.query("SELECT count(*)::int AS count FROM pg_policies WHERE schemaname='assurance_fixture' AND policyname='assurance_owner_boundary'")).rows[0].count; }

test('missing owner and assurance settings deny rows and inserts', async () => {
  assert.deepEqual((await db.query("SELECT current_setting('fixture.owner',true) AS owner,current_setting('fixture.aal',true) AS aal")).rows, [{ owner: null, aal: null }]);
  await db.exec(overlay); await db.exec('SET LOCAL ROLE fixture_authenticated');
  assert.deepEqual(await rows(), []); await rejectsStatement("INSERT INTO assurance_fixture.sensitive_records VALUES('new','A','denied')");
});
test('overlay adds only restrictive policies and preserves table privileges', async () => {
  const grants = await db.query("SELECT relname,relacl::text FROM pg_class WHERE relnamespace='assurance_fixture'::regnamespace ORDER BY relname");
  await db.exec(overlay);
  assert.deepEqual(await db.query("SELECT relname,relacl::text FROM pg_class WHERE relnamespace='assurance_fixture'::regnamespace ORDER BY relname"), grants);
  const policies = (await db.query("SELECT permissive,cmd FROM pg_policies WHERE schemaname='assurance_fixture' AND policyname='assurance_owner_boundary'")).rows;
  assert.deepEqual(policies, [{ permissive: 'RESTRICTIVE', cmd: 'ALL' },{ permissive: 'RESTRICTIVE', cmd: 'ALL' }]);
});
for (const aal of ['', 'aal1', 'aal3', 'AAL2', 'true']) test(`denies unknown or insufficient assurance ${JSON.stringify(aal)} despite permissive OR policy`, async () => {
  await db.exec(overlay); await asOwner(aal); assert.deepEqual(await rows(), []);
  assert.deepEqual((await db.query("UPDATE assurance_fixture.sensitive_records SET value='changed' RETURNING id")).rows, []);
  assert.deepEqual((await db.query('DELETE FROM assurance_fixture.sensitive_records RETURNING id')).rows, []);
  await rejectsStatement("INSERT INTO assurance_fixture.sensitive_records VALUES('new','A','denied')");
});
test('AAL2 allows only own rows and rejects changed ownership through WITH CHECK', async () => {
  await db.exec(overlay); await asOwner(); assert.deepEqual(await rows(), [{id:'a'}]);
  assert.deepEqual((await db.query("UPDATE assurance_fixture.sensitive_records SET value='updated' RETURNING id")).rows, [{id:'a'}]);
  await rejectsStatement("UPDATE assurance_fixture.sensitive_records SET owner_id='B' WHERE id='a'");
  await rejectsStatement("INSERT INTO assurance_fixture.sensitive_records VALUES('foreign','B','denied')");
  await db.exec("INSERT INTO assurance_fixture.sensitive_records VALUES('new','A','allowed')");
  assert.deepEqual((await db.query("DELETE FROM assurance_fixture.sensitive_records WHERE id='new' RETURNING id")).rows, [{id:'new'}]);
});
test('changing simulated owner makes the previous owner invisible', async () => {
  await db.exec(overlay); await asOwner(); assert.deepEqual(await rows(), [{id:'a'}]);
  await asOwner('aal2','B'); assert.deepEqual(await rows(), [{id:'b'}]);
  await asOwner('aal1','A'); assert.deepEqual(await rows(), []);
});
test('UPDATE still needs SELECT privilege', async () => {
  await db.exec(overlay); await db.exec('REVOKE SELECT ON assurance_fixture.sensitive_records FROM fixture_authenticated'); await asOwner();
  await rejectsStatement("UPDATE assurance_fixture.sensitive_records SET value='denied' WHERE id='a'");
});
test('AAL2 cannot reopen existing financial write restrictions', async () => {
  await db.exec(overlay); await asOwner(); assert.deepEqual(await rows('denied_financial'), [{id:'a'}]);
  await rejectsStatement("INSERT INTO assurance_fixture.denied_financial VALUES('new','A','denied')");
  assert.deepEqual((await db.query("UPDATE assurance_fixture.denied_financial SET value='denied' RETURNING id")).rows, []);
  assert.deepEqual((await db.query('DELETE FROM assurance_fixture.denied_financial RETURNING id')).rows, []);
});
test('AAL2 does not restore a revoked financial write grant', async () => {
  await db.exec(overlay); await db.exec('REVOKE INSERT,UPDATE,DELETE ON assurance_fixture.denied_financial FROM fixture_authenticated'); await asOwner();
  await rejectsStatement("INSERT INTO assurance_fixture.denied_financial VALUES('new','A','denied')");
});
test('anonymous role has no permissive policy even with simulated aal2', async () => {
  await db.exec(overlay); await asOwner('aal2','A','fixture_anon'); assert.deepEqual(await rows(), []);
  await rejectsStatement("INSERT INTO assurance_fixture.sensitive_records VALUES('new','A','denied')");
});
test('service BYPASSRLS remains outside policy protection and needs handler enforcement', async () => {
  await db.exec(overlay); await asOwner('aal1','A','fixture_service'); assert.deepEqual(await rows(), [{id:'a'},{id:'b'}]);
  await db.exec("INSERT INTO assurance_fixture.denied_financial VALUES('service','B','bypass demonstrated')");
});
test('reapplication fails atomically without accumulating policies', async () => {
  await db.exec(overlay); await db.exec('SAVEPOINT overlay_retry'); await assert.rejects(db.exec(overlay), /already installed/);
  await db.exec('ROLLBACK TO SAVEPOINT overlay_retry'); assert.equal(await policyCount(),2);
});
test('missing second table fails before installing the first policy', async () => {
  await db.exec('DROP TABLE assurance_fixture.denied_financial; SAVEPOINT missing_table');
  await assert.rejects(db.exec(overlay), /precondition/); await db.exec('ROLLBACK TO SAVEPOINT missing_table'); assert.equal(await policyCount(),0);
});
test('bypass role precondition rejects the overlay', async () => {
  await db.exec('ALTER ROLE fixture_authenticated BYPASSRLS; SAVEPOINT bad_role'); await assert.rejects(db.exec(overlay), /role missing or bypassing/);
  await db.exec('ROLLBACK TO SAVEPOINT bad_role'); assert.equal(await policyCount(),0);
});
test('inherited table ownership fails the RLS precondition', async () => {
  await db.exec(`CREATE ROLE fixture_table_owner NOLOGIN;
    ALTER TABLE assurance_fixture.sensitive_records OWNER TO fixture_table_owner;
    GRANT fixture_table_owner TO fixture_authenticated;
    SAVEPOINT inherited_owner`);
  await assert.rejects(db.exec(overlay), /precondition/);
  await db.exec('ROLLBACK TO SAVEPOINT inherited_owner'); assert.equal(await policyCount(),0);
});
