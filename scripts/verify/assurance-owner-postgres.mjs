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
const label = 'alprax.assurance-policy-run';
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
const sql = (query, app = 'alprax_assurance_policy_check') => command([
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
const candidate = await readFile(new URL('./fixtures/assurance-owner-policy.sql', import.meta.url), 'utf8');
const setup = `BEGIN;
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
  `;
try {
  const context = await command(['context', 'show']);
  const endpoint = JSON.parse(await command(['context', 'inspect', context, '--format', '{{json .Endpoints.docker.Host}}']));
  const localEndpoint = host => typeof host === 'string' && (process.platform === 'win32'
    ? ['npipe:////./pipe/dockerDesktopLinuxEngine', 'npipe:////./pipe/docker_engine'].includes(host)
    : host.startsWith('unix:///'));
  assert.ok(localEndpoint(endpoint), 'Docker context must use a local desktop endpoint');
  if (env.DOCKER_HOST) assert.ok(localEndpoint(env.DOCKER_HOST), 'DOCKER_HOST must be local');
  creationAttempted = true;
  container = await command(['run', '-d', '--rm', '--pull=never', '--network', 'none', '--name', `alprax-assurance-policy-${runId}`,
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
  const run = query => sql(setup + candidate + query + '\nROLLBACK;');
  const owner = (aal='aal2', id='A', role='fixture_authenticated') => {
    assert.ok(['fixture_authenticated','fixture_anon','fixture_service'].includes(role));
    assert.ok(['','aal1','aal2','aal3','AAL2','true'].includes(aal)); assert.ok(['A','B'].includes(id));
    return `SET LOCAL ROLE ${role}; SET LOCAL fixture.owner='${id}'; SET LOCAL fixture.aal='${aal}';`;
  };
  const ids = table => `SELECT coalesce(string_agg(id,',' ORDER BY id),'none') FROM assurance_fixture.${table};`;
  assert.equal(await run(`SELECT current_setting('fixture.owner',true) IS NULL AND current_setting('fixture.aal',true) IS NULL;
    SET LOCAL ROLE fixture_authenticated; ${ids('sensitive_records')}`), 't\nnone');
  await assert.rejects(run("SET LOCAL ROLE fixture_authenticated; INSERT INTO assurance_fixture.sensitive_records VALUES('new','A','denied');"), /row-level security/);
  for (const aal of ['', 'aal1', 'aal3', 'AAL2', 'true']) {
    assert.equal(await run(owner(aal) + ids('sensitive_records') + "UPDATE assurance_fixture.sensitive_records SET value='denied' RETURNING id; DELETE FROM assurance_fixture.sensitive_records RETURNING id;"), 'none');
    await assert.rejects(run(owner(aal) + "INSERT INTO assurance_fixture.sensitive_records VALUES('new','A','denied');"), /row-level security/);
  }
  assert.equal(await run(owner() + ids('sensitive_records') + "UPDATE assurance_fixture.sensitive_records SET value='updated' RETURNING id; INSERT INTO assurance_fixture.sensitive_records VALUES('new','A','allowed'); DELETE FROM assurance_fixture.sensitive_records WHERE id='new' RETURNING id;"), 'a\na\nnew');
  await assert.rejects(run(owner() + "UPDATE assurance_fixture.sensitive_records SET owner_id='B' WHERE id='a';"), /row-level security/);
  await assert.rejects(run(owner() + "INSERT INTO assurance_fixture.sensitive_records VALUES('foreign','B','denied');"), /row-level security/);
  assert.equal(await run(owner() + ids('sensitive_records') + owner('aal2','B') + ids('sensitive_records') + owner('aal1','A') + ids('sensitive_records')), 'a\nb\nnone');
  await assert.rejects(run('REVOKE SELECT ON assurance_fixture.sensitive_records FROM fixture_authenticated;' + owner() + "UPDATE assurance_fixture.sensitive_records SET value='denied' WHERE id='a';"), /permission denied/);
  assert.equal(await run(owner() + ids('denied_financial') + "UPDATE assurance_fixture.denied_financial SET value='denied' RETURNING id; DELETE FROM assurance_fixture.denied_financial RETURNING id;"), 'a');
  await assert.rejects(run(owner() + "INSERT INTO assurance_fixture.denied_financial VALUES('new','A','denied');"), /row-level security/);
  await assert.rejects(run('REVOKE INSERT,UPDATE,DELETE ON assurance_fixture.denied_financial FROM fixture_authenticated;' + owner() + "INSERT INTO assurance_fixture.denied_financial VALUES('new','A','denied');"), /permission denied/);
  assert.equal(await run(owner('aal2','A','fixture_anon') + ids('sensitive_records')), 'none');
  await assert.rejects(run(owner('aal2','A','fixture_anon') + "INSERT INTO assurance_fixture.sensitive_records VALUES('new','A','denied');"), /row-level security/);
  assert.equal(await run(owner('aal1','A','fixture_service') + ids('sensitive_records') + "INSERT INTO assurance_fixture.denied_financial VALUES('service','B','bypass');"), 'a,b');
  // Run failed overlays in a PL/pgSQL subtransaction, then assert policy rollback.
  const rejectOverlay = (change, message, expected) => sql(setup + change + `DO $outer$ BEGIN
    BEGIN EXECUTE $candidate$${candidate}$candidate$; RAISE EXCEPTION 'Unexpected overlay success';
    EXCEPTION WHEN OTHERS THEN IF SQLERRM NOT LIKE '%${message}%' THEN RAISE; END IF; END;
    END $outer$;
    SELECT count(*) FROM pg_policies WHERE schemaname='assurance_fixture' AND policyname='assurance_owner_boundary'; ROLLBACK;`).then(value => assert.equal(value, expected));
  await rejectOverlay(candidate, 'already installed', '2');
  await rejectOverlay('DROP TABLE assurance_fixture.denied_financial;', 'precondition', '0');
  await rejectOverlay('ALTER ROLE fixture_authenticated BYPASSRLS;', 'role missing or bypassing', '0');
  await rejectOverlay('CREATE ROLE fixture_table_owner; ALTER TABLE assurance_fixture.sensitive_records OWNER TO fixture_table_owner; GRANT fixture_table_owner TO fixture_authenticated;', 'precondition', '0');
  assert.equal(await sql(setup + `CREATE TEMP TABLE prior_grants AS SELECT relname,relacl::text acl FROM pg_class WHERE relnamespace='assurance_fixture'::regnamespace;
    ${candidate}
    SELECT NOT EXISTS(SELECT relname,relacl::text FROM pg_class WHERE relnamespace='assurance_fixture'::regnamespace EXCEPT SELECT relname,acl FROM prior_grants)
      AND NOT EXISTS(SELECT relname,acl FROM prior_grants EXCEPT SELECT relname,relacl::text FROM pg_class WHERE relnamespace='assurance_fixture'::regnamespace);
    SELECT count(*) FROM pg_policies WHERE schemaname='assurance_fixture' AND policyname='assurance_owner_boundary' AND permissive='RESTRICTIVE' AND cmd='ALL'; ROLLBACK;`), 't\n2');
  console.log('PASS: synthetic owner+AAL policies, NULL/unknown denial, permissive OR constraints, WITH CHECK, financial denial, role bypass limitation and atomic preconditions; not JWT or hosted policy proof');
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
    console.log('Removed owned disposable assurance-policy containers; image retained');
  }
}
