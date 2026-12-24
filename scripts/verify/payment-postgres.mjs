import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import assert from 'node:assert/strict';

// Dedicated, disposable PostgreSQL contract test. Never accepts a database URL.
const image = 'postgres@sha256:54e0dd8e8cddcdbb9156c2486eed5a43eccb7214d7c6828097d41ce049fb3984';
const desktopDocker = 'C:\\Program Files\\Docker\\Docker\\resources\\bin\\docker.exe';
const docker = process.platform === 'win32' && existsSync(desktopDocker) ? desktopDocker : 'docker';
const env = { ...process.env };
if (docker === desktopDocker) env.PATH = `${path.dirname(docker)};${env.PATH || ''}`;
const runId = randomUUID();
const label = 'alprax.payment-contract-run';
let container;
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
const sql = (query, app = 'alprax_contract_check') => command([
  'exec', '-i', '-e', `PGAPPNAME=${app}`, container,
  'psql', '-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres', '-d', 'postgres',
], query);
function holdTransaction(query, app, role = 'contract_backend') {
  assert.ok(['contract_backend', 'contract_provisioner'].includes(role));
  return new Promise((resolve, reject) => {
    const child = spawn(docker, ['exec', '-i', '-e', `PGAPPNAME=${app}`, container,
      'psql', '-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres', '-d', 'postgres'],
    { env, shell: false, windowsHide: true, stdio: 'pipe' });
    let output = '', errors = '', ready = false, complete;
    const done = new Promise(doneResolve => { complete = doneResolve; });
    const timer = setTimeout(() => child.kill(), 45000);
    child.stdout.on('data', data => {
      output += data;
      if (!ready && output.includes('ALPRAX_HOLD_READY')) {
        ready = true;
        resolve({ finish: () => { child.stdin.end('COMMIT;\n'); return done; } });
      }
    });
    child.stderr.on('data', data => { errors += data; });
    child.stdin.on('error', () => {});
    child.on('error', error => { clearTimeout(timer); complete({ error }); reject(error); });
    child.on('close', code => {
      clearTimeout(timer);
      const error = new Error(`Held transaction ended (${code}): ${errors.trim()}`);
      complete(code === 0 ? { value: output.replace('ALPRAX_HOLD_READY', '').trim() } : { error });
      if (!ready) reject(error);
    });
    // Keep stdin open: only the observing session releases this transaction.
    child.stdin.write(`BEGIN; SET LOCAL ROLE ${role}; ${query}\nSELECT 'ALPRAX_HOLD_READY';\n`);
  });
}
async function until(check, message) {
  const deadline = Date.now() + 15000;
  do {
    if (await check()) return;
    await new Promise(resolve => setTimeout(resolve, 150));
  } while (Date.now() < deadline);
  throw new Error(message);
}
const attempt = '11111111-1111-4111-8111-111111111111';
const owner = '22222222-2222-4222-8222-222222222222';
const confirm = `select payment_contract.confirm_provider_payment('${attempt}','${owner}',
  'pi_fixture','cus_fixture',1050,1050,'usd','succeeded');`;
const reset = `truncate payment_contract.funding,payment_contract.attempts;
  insert into payment_contract.attempts(id,owner_id,provider_id,customer_id,amount_minor,currency)
  values ('${attempt}','${owner}','pi_fixture','cus_fixture',1050,'usd');`;
try {
  container = await command(['run', '-d', '--rm', '--network', 'none', '--name', `alprax-contract-${runId}`,
    '--label', `${label}=${runId}`, '--memory', '512m', '--cpus', '1',
    '--tmpfs', '/var/lib/postgresql/data:rw,nosuid,nodev,size=256m',
    '-e', 'POSTGRES_HOST_AUTH_METHOD=trust', image,
    '-c', 'statement_timeout=30000', '-c', 'idle_in_transaction_session_timeout=45000']);
  assert.match(container, /^[a-f0-9]{64}$/);
  await until(async () => {
    try { await command(['exec', container, 'pg_isready', '-h', '127.0.0.1', '-U', 'postgres']); return true; }
    catch { return false; }
  }, 'Isolated PostgreSQL did not become ready');
  const config = JSON.parse(await command(['inspect', container]))[0];
  assert.equal(config.HostConfig.NetworkMode, 'none');
  assert.equal(Object.keys(config.HostConfig.PortBindings || {}).length, 0);
  assert.equal(config.Mounts.some(mount => mount.Type === 'bind' || mount.Type === 'volume'), false);
  console.log(`PostgreSQL ${await sql('show server_version;')} — network none, no ports or persistent mounts`);
  await sql(await readFile(new URL('./fixtures/payment-contract.sql', import.meta.url), 'utf8'));
  for (const conflicting of [false, true]) {
    await sql('truncate payment_contract.customer_mappings;');
    const register = customer => `select payment_contract.register_customer_mapping('${owner}','${customer}','acct_fixture',false);`;
    const held = await holdTransaction(register('cus_original'), 'alprax_mapping_first', 'contract_provisioner');
    const contender = sql(`set role contract_provisioner; ${register(conflicting ? 'cus_changed' : 'cus_original')}`, 'alprax_mapping_second')
      .then(value => ({ value }), error => ({ error }));
    await until(async () => (await sql(`select count(*) from pg_stat_activity
      where application_name='alprax_mapping_second' and wait_event_type='Lock'
      and cardinality(pg_blocking_pids(pid)) > 0;`)) === '1', 'Mapping registration did not wait on a lock');
    const [firstMapping, secondMapping] = await Promise.all([held.finish(), contender]);
    if (firstMapping.error) throw firstMapping.error;
    assert.equal(firstMapping.value, 'cus_original');
    if (conflicting) assert.match(secondMapping.error?.message || '', /mapping conflict/);
    else {
      if (secondMapping.error) throw secondMapping.error;
      assert.equal(secondMapping.value, 'cus_original');
    }
    assert.equal(await sql('select customer_id from payment_contract.customer_mappings;'), 'cus_original');
    assert.equal(await sql('select count(*) from payment_contract.customer_mappings;'), '1');
  }
  console.log('PASS: concurrent mapping retries agree; conflicting registration cannot replace the winner');
  const reserve = `select payment_contract.reserve_attempt('${owner}','same-request','cus_fixture',1050,'usd');`;
  const reservationOne = await holdTransaction(reserve, 'alprax_reserve_first');
  const reservationTwo = sql(`set role contract_backend; ${reserve}`, 'alprax_reserve_second')
    .then(value => ({ value }), error => ({ error }));
  await until(async () => (await sql(`select count(*) from pg_stat_activity
    where application_name='alprax_reserve_second' and wait_event_type='Lock'
    and cardinality(pg_blocking_pids(pid)) > 0;`)) === '1', 'Duplicate reservation did not wait on a lock');
  const reservations = await Promise.all([reservationOne.finish(), reservationTwo]);
  for (const result of reservations) if (result.error) throw result.error;
  assert.equal(reservations[0].value.trim(), reservations[1].value.trim());
  assert.match(reservations[0].value.trim(), /^[a-f0-9-]{36}$/);
  assert.equal(await sql('select count(*) from payment_contract.attempts;'), '1');
  assert.equal(await sql('select state from payment_contract.attempts;'), 'reserved');
  await assert.rejects(sql(`set role contract_backend; ${reserve.replace('1050', '999')}`), /input mismatch/);
  console.log('PASS: concurrent same-key reservation returns one server attempt; changed request denied');
  await sql(reset);

  // Begin a genuine first connection and hold its row lock after confirmation.
  const first = await holdTransaction(confirm, 'alprax_contract_first');
  const second = sql(`set role contract_backend; ${confirm}`, 'alprax_contract_second')
    .then(value => ({ value }), error => ({ error }));
  await until(async () => (await sql(`select count(*) from pg_stat_activity
    where application_name='alprax_contract_second' and wait_event_type='Lock'
    and cardinality(pg_blocking_pids(pid)) > 0;`)) === '1', 'Second session did not demonstrably wait for a lock');
  const results = await Promise.all([first.finish(), second]);
  for (const result of results) if (result.error) throw result.error;
  assert.equal(results[0].value.trim(), results[1].value.trim());
  assert.match(results[0].value.trim(), /^[a-f0-9-]{36}$/);
  assert.equal(await sql('select count(*) from payment_contract.funding;'), '1');
  assert.equal(await sql('select state from payment_contract.attempts;'), 'confirmed');
  assert.equal(await sql('select state from payment_contract.funding;'), 'pending_settlement');
  console.log('PASS: observed multi-session lock contention; duplicate returns same ID with one pending record');

  await assert.rejects(sql(`set role contract_backend; ${confirm.replace('1050,1050', '1050,999')}`), /evidence mismatch/);
  await assert.rejects(sql(`set role contract_browser; ${confirm}`), /permission denied/);
  await assert.rejects(sql("set role contract_browser; update payment_contract.attempts set amount_minor=1;"), /permission denied/);
  console.log('PASS: conflicting retry, browser RPC and direct mutation denied');

  await sql(reset);
  await sql(`create function payment_contract.test_fail_update() returns trigger language plpgsql as $$
    begin raise exception 'Injected update failure'; end; $$;
    create trigger fail_update before update on payment_contract.attempts
    for each row execute function payment_contract.test_fail_update();`);
  await assert.rejects(sql(`set role contract_backend; ${confirm}`), /Injected update failure/);
  assert.equal(await sql('select count(*) from payment_contract.funding;'), '0');
  assert.equal(await sql('select state from payment_contract.attempts;'), 'created');
  console.log('PASS: failure after funding insert rolls back both changes');
  // Permission smoke test on minimal public tables. Full legacy column definitions
  // and adversarial column/inheritance cases are covered by the PGlite suite.
  await sql('create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls; grant usage on schema public to anon,authenticated,service_role;');
  for (const table of ['orders','payment_intents','funding_transactions']) {
    await sql(`create table public.${table}(id uuid primary key, user_id uuid not null, status text);
      insert into public.${table} values ('11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222222','pending');
      grant all on public.${table} to anon,authenticated,service_role;
      alter table public.${table} enable row level security;
      create policy fixture_owner on public.${table} for all to authenticated
      using(user_id=nullif(current_setting('fixture.user_id',true),'')::uuid)
      with check(user_id=nullif(current_setting('fixture.user_id',true),'')::uuid);`);
  }
  await sql(await readFile(new URL('./fixtures/legacy-payment-write-containment.sql', import.meta.url), 'utf8'));
  for (const table of ['orders','payment_intents','funding_transactions']) {
    assert.equal(await sql(`set role authenticated; set fixture.user_id='22222222-2222-4222-8222-222222222222'; select count(*) from public.${table};`),'1');
    await assert.rejects(sql(`set role authenticated; truncate public.${table};`),/permission denied/);
    await sql(`grant insert,update,delete on public.${table} to authenticated,anon;
      create policy fixture_admin on public.${table} for all to authenticated using(true) with check(true);`);
    assert.equal(await sql(`set role authenticated; update public.${table} set status='forged' returning id;`),'');
    await assert.rejects(sql(`set role authenticated; insert into public.${table} values(gen_random_uuid(),'22222222-2222-4222-8222-222222222222','forged');`),/row-level security/);
    assert.equal(await sql(`set role anon; select count(*) from public.${table};`),'0');
    assert.equal(await sql(`set role service_role; update public.${table} set status='backend' returning status;`),'backend');
  }
  console.log('PASS: legacy containment preserves reads/backend writes and denies browser mutation with permissive admin policies');
} finally {
  if (container && /^[a-f0-9]{64}$/.test(container)) {
    const owned = JSON.parse(await command(['inspect', container]))[0];
    assert.equal(owned.Config.Labels[label], runId, 'Refusing cleanup of an unrelated container');
    await command(['stop', '--time', '2', container]);
    console.log('Removed the owned disposable container; downloaded image retained');
  }
}
