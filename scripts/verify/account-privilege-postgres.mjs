import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import assert from 'node:assert/strict';
import { waitForRemoval } from './container-cleanup.mjs';

// Dedicated, disposable PostgreSQL contract test. Never accepts a database URL.
const image = 'postgres@sha256:54e0dd8e8cddcdbb9156c2486eed5a43eccb7214d7c6828097d41ce049fb3984';
const desktopDocker = 'C:\\Program Files\\Docker\\Docker\\resources\\bin\\docker.exe';
const docker = process.platform === 'win32' && existsSync(desktopDocker) ? desktopDocker : 'docker';
const env = { ...process.env };
if (docker === desktopDocker) env.PATH = `${path.dirname(docker)};${env.PATH || ''}`;
const runId = randomUUID();
const label = 'alprax.account-privilege-run';
let container;
let creationAttempted = false;
function command(args, input = '') {
  return new Promise((resolve, reject) => {
    const child = spawn(docker, args, { env, shell: false, windowsHide: true, stdio: 'pipe' });
    let stdout = '', stderr = '';
    const timer = setTimeout(() => child.kill(), 45000);
    child.stdout.on('data', data => { stdout += data; });
    child.stderr.on('data', data => { stderr += data; });
    child.on('error', error => { clearTimeout(timer); reject(error); });
    child.on('close', code => {
      clearTimeout(timer);
      if (code === 0) resolve(stdout.trim());
      else reject(new Error(`Docker command failed (${code}): ${stderr.trim()}`));
    });
    child.stdin.on('error', () => {}); // early process failure is reported by close/error
    child.stdin.end(input);
  });
}
const sql = (query, app = 'alprax_account_privilege_check') => command([
  'exec', '-i', '-e', `PGAPPNAME=${app}`, container,
  'psql', '-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres', '-d', 'postgres',
], query);
async function until(check, message) {
  const deadline = Date.now() + 15000;
  do {
    if (await check()) return;
    await new Promise(resolve => setTimeout(resolve, 150));
  } while (Date.now() < deadline);
  throw new Error(message);
}
const candidate = await readFile(new URL('./fixtures/account-administrative-privilege-containment.sql', import.meta.url), 'utf8');
const setup = `
  DROP TABLE IF EXISTS public.profiles,public.stellar_accounts CASCADE;
  DROP FUNCTION IF EXISTS public.fixture_profile_trigger();
  DO $$ DECLARE r text; BEGIN FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role','extra_role'] LOOP
    IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname=r) THEN EXECUTE format('DROP OWNED BY %I',r); EXECUTE format('DROP ROLE %I',r); END IF;
  END LOOP; END $$;
  CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
  GRANT USAGE ON SCHEMA public TO anon,authenticated,service_role;
  CREATE TABLE public.profiles(id text PRIMARY KEY,user_id text NOT NULL,label text,trigger_seen boolean DEFAULT false);
  CREATE TABLE public.stellar_accounts(id text PRIMARY KEY,user_id text NOT NULL,label text);
  CREATE FUNCTION public.fixture_profile_trigger() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN NEW.trigger_seen=true; RETURN NEW; END $$;
  CREATE TRIGGER fixture_profile_trigger BEFORE INSERT OR UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.fixture_profile_trigger();
  DO $$ DECLARE t text; BEGIN FOREACH t IN ARRAY ARRAY['profiles','stellar_accounts'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
    EXECUTE format('GRANT ALL ON public.%I TO anon,authenticated,service_role',t);
    EXECUTE format('GRANT ALL ON public.%I TO service_role WITH GRANT OPTION',t);
    EXECUTE format('GRANT REFERENCES(id) ON public.%I TO service_role WITH GRANT OPTION',t);
    EXECUTE format('GRANT TRUNCATE,TRIGGER,REFERENCES ON public.%I TO PUBLIC',t);
    EXECUTE format('CREATE POLICY fixture_owner ON public.%I FOR ALL TO authenticated USING (user_id=current_setting(''fixture.owner'',true)) WITH CHECK(user_id=current_setting(''fixture.owner'',true))',t);
    EXECUTE format('INSERT INTO public.%I(id,user_id,label) VALUES (''other'',''B'',''untouched'')',t);
  END LOOP; END $$;
`;
const aclSnapshot = `SELECT jsonb_agg(to_jsonb(s) ORDER BY s.relname) FROM (
  SELECT c.relname,c.relacl::text,c.relrowsecurity,
    (SELECT jsonb_agg(jsonb_build_object('col',a.attname,'acl',a.attacl::text) ORDER BY a.attnum) FROM pg_attribute a WHERE a.attrelid=c.oid AND a.attnum>0) columns,
    (SELECT jsonb_agg(to_jsonb(p) ORDER BY p.policyname) FROM pg_policies p WHERE p.schemaname='public' AND p.tablename=c.relname) policies
  FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname IN('profiles','stellar_accounts')
) s;`;
const preserved = `SELECT jsonb_agg(to_jsonb(s) ORDER BY s.relname) FROM (
 SELECT c.relname,c.relrowsecurity,c.relforcerowsecurity,
 (SELECT jsonb_agg(to_jsonb(x) ORDER BY x.grantor,x.grantee,x.privilege_type,x.is_grantable) FROM aclexplode(c.relacl) x
 WHERE x.grantee=(SELECT oid FROM pg_roles WHERE rolname='service_role') OR x.privilege_type NOT IN('TRUNCATE','TRIGGER','REFERENCES')) acl,
 (SELECT jsonb_agg(jsonb_build_object('col',a.attname,'acl',a.attacl::text) ORDER BY a.attnum) FROM pg_attribute a WHERE a.attrelid=c.oid AND a.attnum>0) columns,
 (SELECT jsonb_agg(to_jsonb(p) ORDER BY p.policyname) FROM pg_policies p WHERE p.schemaname='public' AND p.tablename=c.relname) policies,
 (SELECT jsonb_agg(jsonb_build_object('name',t.tgname,'enabled',t.tgenabled) ORDER BY t.tgname) FROM pg_trigger t WHERE t.tgrelid=c.oid AND NOT t.tgisinternal) triggers
 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname IN('profiles','stellar_accounts')) s;`;
async function rejectedCase(adversary, pattern) {
  await sql(setup + adversary);
  const before = await sql(aclSnapshot);
  await assert.rejects(sql(candidate), pattern);
  assert.equal(await sql(aclSnapshot), before, 'Failed candidate changed committed ACLs');
}
try {
  const context = await command(['context', 'show']);
  const endpoint = JSON.parse(await command(['context', 'inspect', context, '--format', '{{json .Endpoints.docker.Host}}']));
  const localEndpoint = host => typeof host === 'string' && (process.platform === 'win32'
    ? ['npipe:////./pipe/dockerDesktopLinuxEngine', 'npipe:////./pipe/docker_engine'].includes(host)
    : host.startsWith('unix:///'));
  assert.ok(localEndpoint(endpoint), 'Docker context must use a local desktop endpoint');
  if (env.DOCKER_HOST) assert.ok(localEndpoint(env.DOCKER_HOST), 'DOCKER_HOST must be local');
  creationAttempted = true;
  container = await command(['run', '-d', '--rm', '--pull=never', '--network', 'none', '--name', `alprax-account-privilege-${runId}`,
    '--label', `${label}=${runId}`, '--memory', '512m', '--cpus', '1',
    '--tmpfs', '/var/lib/postgresql/data:rw,nosuid,nodev,size=256m',
    '-e', 'POSTGRES_HOST_AUTH_METHOD=trust', image,
    '-c', 'statement_timeout=30000', '-c', 'lock_timeout=10000', '-c', 'idle_in_transaction_session_timeout=45000']);
  assert.match(container, /^[a-f0-9]{64}$/);
  await until(async () => {
    try { await command(['exec', container, 'pg_isready', '-h', '127.0.0.1', '-U', 'postgres']); return true; }
    catch { return false; }
  }, 'Isolated PostgreSQL did not become ready');
  const config = JSON.parse(await command(['inspect', container]))[0];
  assert.equal(config.Config.Labels[label], runId);
  assert.equal(config.HostConfig.NetworkMode, 'none');
  assert.equal(Object.keys(config.HostConfig.PortBindings || {}).length, 0);
  assert.equal(config.Mounts.some(mount => mount.Type === 'bind' || mount.Type === 'volume'), false);
  const version = await sql('SHOW server_version');
  assert.match(version, /^15\.19(?:\s|$)/);
  console.log(`PostgreSQL ${version}: network none, no published ports, no persistent mounts`);
  await sql(setup);
  const baseline = await sql(preserved);
  await sql(candidate);
  assert.equal(await sql(preserved), baseline, 'CRUD, explicit service ACLs, RLS or triggers changed');
  const once = await sql(aclSnapshot);
  await sql(candidate);
  assert.equal(await sql(aclSnapshot), once, 'Candidate is not idempotent');
  for (const table of ['profiles','stellar_accounts']) {
    for (const role of ['anon','authenticated']) {
      for (const privilege of ['TRUNCATE','TRIGGER','REFERENCES']) {
        const fn = privilege==='REFERENCES' ? 'has_any_column_privilege' : 'has_table_privilege';
        assert.equal(await sql(`SELECT ${fn}('${role}','public.${table}','${privilege}')`),'f');
      }
      await assert.rejects(sql(`SET ROLE ${role}; TRUNCATE public.${table}`), /permission denied/);
    }
    assert.equal(await sql(`SET ROLE authenticated; SET fixture.owner='A';
      INSERT INTO public.${table}(id,user_id,label) VALUES ('own','A','before');
      SELECT count(*) FROM public.${table};
      UPDATE public.${table} SET label='after' RETURNING id;
      ${table==='profiles' ? 'SELECT trigger_seen FROM public.profiles;' : ''}
      DELETE FROM public.${table} RETURNING id;`),table==='profiles' ? '1\nown\nt\nown' : '1\nown\nown');
    assert.equal(await sql(`SELECT label FROM public.${table} WHERE id='other'`),'untouched');
    assert.equal(await sql(`SET ROLE service_role; UPDATE public.${table} SET label='service' RETURNING id`),'other');
  }
  console.log('PASS: idempotence, browser administrative denial, owner CRUD, installed profile trigger, RLS and explicit service table/column grant options');
  for (const privilege of ['TRUNCATE','TRIGGER','REFERENCES']) await rejectedCase(`CREATE ROLE extra_role; GRANT extra_role TO authenticated; GRANT ${privilege} ON public.stellar_accounts TO extra_role;`,/Residual browser administrative privileges/);
  await rejectedCase('CREATE ROLE extra_role; GRANT extra_role TO authenticated; GRANT REFERENCES(id) ON public.stellar_accounts TO extra_role;',/Residual browser administrative privileges/);
  await rejectedCase(`CREATE ROLE extra_role; GRANT TRIGGER ON public.stellar_accounts TO authenticated WITH GRANT OPTION;
    SET ROLE authenticated; GRANT TRIGGER ON public.stellar_accounts TO extra_role; RESET ROLE;`,/dependent privileges exist/);
  console.log('PASS: inherited table/column rights and RESTRICT dependencies reject with committed ACL rollback');
  await sql(setup + 'GRANT REFERENCES(id) ON public.stellar_accounts TO PUBLIC,authenticated;');
  await sql(candidate);
  assert.equal(await sql("SELECT has_any_column_privilege('authenticated','public.stellar_accounts','REFERENCES')"),'f');
  console.log('PASS: direct column REFERENCES grants removed by table-level REVOKE');
} finally {
  if (creationAttempted) {
    // Discover by this run's exact UUID label even if docker run failed before returning its ID.
    const discovered = await command(['ps', '-aq', '--no-trunc', '--filter', `label=${label}=${runId}`]);
    const ids = discovered.split(/\s+/).filter(Boolean);
    for (const id of ids) {
      assert.match(id, /^[a-f0-9]{64}$/);
      const owned = JSON.parse(await command(['inspect', id]))[0];
      assert.equal(owned.Config.Labels[label], runId, 'Refusing cleanup of an unrelated container');
      await command(['stop', '--time', '2', id]);
    }
    assert.equal(await waitForRemoval(() => command(['ps', '-aq', '--filter', `label=${label}=${runId}`])), '', 'Owned container cleanup incomplete');
    console.log('Removed owned disposable account-privilege containers; image retained');
  }
}
