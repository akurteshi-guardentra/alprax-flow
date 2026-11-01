import { before, after, beforeEach, afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
// Fresh in-memory PostgreSQL only. No application modules, migrations, clients or network.
const candidate = await readFile(new URL('./fixtures/account-administrative-privilege-containment.sql', import.meta.url), 'utf8');
let db;
before(async () => { db = new PGlite(); });
after(async () => { await db?.close(); });
beforeEach(async () => {
  await db.exec(`BEGIN;
    CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS;
    GRANT USAGE ON SCHEMA public TO anon,authenticated,service_role;
    CREATE TABLE public.profiles(id text PRIMARY KEY, user_id text NOT NULL, label text, trigger_seen boolean DEFAULT false);
    CREATE TABLE public.stellar_accounts(id text PRIMARY KEY, user_id text NOT NULL, label text);
    CREATE FUNCTION public.fixture_profile_trigger() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN NEW.trigger_seen=true; RETURN NEW; END $$;
    CREATE TRIGGER fixture_profile_trigger BEFORE INSERT OR UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.fixture_profile_trigger();
  `);
  for (const table of ['profiles', 'stellar_accounts']) await db.exec(`
    ALTER TABLE public.${table} ENABLE ROW LEVEL SECURITY;
    GRANT ALL ON public.${table} TO anon,authenticated,service_role;
    GRANT ALL ON public.${table} TO service_role WITH GRANT OPTION;
    GRANT REFERENCES(id) ON public.${table} TO service_role WITH GRANT OPTION;
    GRANT TRUNCATE,TRIGGER,REFERENCES ON public.${table} TO PUBLIC;
    CREATE POLICY fixture_owner ON public.${table} FOR ALL TO authenticated
      USING (user_id=current_setting('fixture.owner',true)) WITH CHECK (user_id=current_setting('fixture.owner',true));
    INSERT INTO public.${table}(id,user_id,label) VALUES ('other','B','unchanged');
  `);
});
afterEach(async () => { await db.exec('ROLLBACK'); });
async function snapshot() {
  return (await db.query(`SELECT c.relname,c.relacl::text,c.relrowsecurity,c.relforcerowsecurity,
    (SELECT jsonb_agg(to_jsonb(p) ORDER BY p.policyname) FROM pg_policies p WHERE p.schemaname='public' AND p.tablename=c.relname) policies,
    (SELECT jsonb_agg(jsonb_build_object('name',a.attname,'acl',a.attacl::text) ORDER BY a.attnum) FROM pg_attribute a WHERE a.attrelid=c.oid AND a.attnum>0) columns,
    (SELECT jsonb_agg(jsonb_build_object('name',t.tgname,'enabled',t.tgenabled) ORDER BY t.tgname) FROM pg_trigger t WHERE t.tgrelid=c.oid AND NOT t.tgisinternal) triggers
    FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname IN ('profiles','stellar_accounts') ORDER BY c.relname`)).rows;
}
async function allowed(role, table, privilege, column = false) {
  return (await db.query(`SELECT ${column ? 'has_any_column_privilege' : 'has_table_privilege'}($1,$2,$3) allowed`, [role, `public.${table}`, privilege])).rows[0].allowed;
}
async function rejectAtomic(pattern) {
  const before = await snapshot();
  await db.exec('SAVEPOINT candidate');
  await assert.rejects(db.exec(candidate), pattern);
  await db.exec('ROLLBACK TO SAVEPOINT candidate');
  assert.deepEqual(await snapshot(), before);
}

test('removes only administrative browser rights, is idempotent, preserves policies and explicit service privileges', async () => {
  const before = await snapshot();
  await db.exec(candidate);
  const first = await snapshot();
  await db.exec(candidate);
  assert.deepEqual(await snapshot(), first);
  for (let i=0;i<first.length;i++) {
    const { relacl: _old, ...oldStructure } = before[i];
    const { relacl: _new, ...newStructure } = first[i];
    assert.deepEqual(newStructure, oldStructure);
  }
  for (const table of ['profiles','stellar_accounts']) {
    for (const role of ['anon','authenticated']) {
      for (const privilege of ['TRUNCATE','TRIGGER','REFERENCES']) assert.equal(await allowed(role,table,privilege,privilege==='REFERENCES'),false);
      for (const privilege of ['SELECT','INSERT','UPDATE','DELETE']) assert.equal(await allowed(role,table,privilege),true);
    }
    for (const privilege of ['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','TRIGGER','REFERENCES']) assert.equal(await allowed('service_role',table,privilege),true);
  }
});

test('owner CRUD and an already-installed profile trigger still work; foreign rows stay inaccessible', async () => {
  await db.exec(candidate);
  await db.exec("SET LOCAL fixture.owner='A'; SET LOCAL ROLE authenticated");
  for (const table of ['profiles','stellar_accounts']) {
    await db.exec(`INSERT INTO public.${table}(id,user_id,label) VALUES ('own','A','before')`);
    assert.deepEqual((await db.query(`SELECT id FROM public.${table}`)).rows,[{id:'own'}]);
    assert.equal((await db.query(`UPDATE public.${table} SET label='after' RETURNING id`)).rows.length,1);
    if (table==='profiles') assert.equal((await db.query('SELECT trigger_seen FROM public.profiles')).rows[0].trigger_seen,true);
    assert.equal((await db.query(`DELETE FROM public.${table} RETURNING id`)).rows.length,1);
  }
  await db.exec('RESET ROLE');
  for (const table of ['profiles','stellar_accounts']) assert.deepEqual((await db.query(`SELECT id,label FROM public.${table}`)).rows,[{id:'other',label:'unchanged'}]);
});

for (const privilege of ['TRUNCATE','TRIGGER','REFERENCES']) test(`rolls back both tables when inherited ${privilege} remains`, async () => {
  await db.exec(`CREATE ROLE inherited_capability; GRANT inherited_capability TO authenticated; GRANT ${privilege} ON public.stellar_accounts TO inherited_capability`);
  await rejectAtomic(/Residual browser administrative privileges/);
});
for (const grantee of ['authenticated','PUBLIC','inherited_capability']) test(`contains direct or rejects residual column REFERENCES via ${grantee}`, async () => {
  if (grantee==='inherited_capability') await db.exec('CREATE ROLE inherited_capability; GRANT inherited_capability TO authenticated');
  await db.exec(`GRANT REFERENCES(id) ON public.stellar_accounts TO ${grantee}`);
  if (grantee === 'inherited_capability') await rejectAtomic(/Residual browser administrative privileges/);
  else {
    await db.exec(candidate);
    assert.equal(await allowed('authenticated','stellar_accounts','REFERENCES',true),false);
    assert.equal(await allowed('anon','stellar_accounts','REFERENCES',true),false);
  }
});
for (const role of ['anon','authenticated','service_role']) test(`fails closed for missing ${role}`, async () => {
  await db.exec(`DROP OWNED BY ${role}; DROP ROLE ${role}`);
  await rejectAtomic(/Required account roles missing/);
});
for (const table of ['profiles','stellar_accounts']) test(`fails closed for missing ${table}`, async () => {
  await db.exec(`DROP TABLE public.${table}`);
  await rejectAtomic(/Required account table missing/);
});
for (const attribute of ['SUPERUSER','BYPASSRLS']) test(`fails closed for browser ${attribute}`, async () => {
  await db.exec(`ALTER ROLE authenticated ${attribute}`);
  await rejectAtomic(/Browser bypass/);
});
test('fails closed for inherited browser table ownership', async () => {
  await db.exec('CREATE ROLE account_owner; GRANT account_owner TO authenticated; ALTER TABLE public.stellar_accounts OWNER TO account_owner');
  await rejectAtomic(/Browser ownership/);
});
test('does not invent service grants when service relied only on PUBLIC administrative rights', async () => {
  await db.exec('REVOKE TRUNCATE,TRIGGER,REFERENCES ON public.profiles,public.stellar_accounts FROM service_role');
  assert.equal(await allowed('service_role','profiles','TRUNCATE'),true);
  await db.exec(candidate);
  assert.equal(await allowed('service_role','profiles','TRUNCATE'),false);
  assert.equal(await allowed('service_role','profiles','SELECT'),true);
});

test('dependent grant chains fail under RESTRICT and roll back without changing downstream roles', async () => {
  await db.exec(`CREATE ROLE dependent_grantee;
    GRANT TRIGGER ON public.stellar_accounts TO authenticated WITH GRANT OPTION;
    SET LOCAL ROLE authenticated;
    GRANT TRIGGER ON public.stellar_accounts TO dependent_grantee;
    RESET ROLE;`);
  await rejectAtomic(/dependent privileges exist/);
  assert.equal(await allowed('dependent_grantee','stellar_accounts','TRIGGER'),true);
});
