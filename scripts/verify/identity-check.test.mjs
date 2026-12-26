import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { askAnswer, isSigned, openCheck, readNews } from '../../supabase/functions/_shared/identity-check.ts';

const id = n => `${String(n).repeat(8)}-1111-4111-8111-111111111111`;
const [ana, ben, first, second] = [1, 2, 8, 9].map(id);
let db;
const value = async (sql, args) => Object.values((await db.query(sql, args)).rows[0])[0];
const result = (owner, session, state, at) => value('select public.identity_check_result($1,$2,$3,$4)', [owner, session, state, at]);
async function mine(user, claims = {}, name = 'my_identity_check') {
  await db.query("select set_config('request.jwt.claims',$1,false)", [JSON.stringify({ sub: user, aal: 'aal1', ...claims })]);
  await db.exec('set role authenticated');
  try { return (await db.query(`select public.${name}() as answer`)).rows[0].answer; } finally { await db.exec('reset role'); }
}

before(async () => {
  db = new PGlite();
  await db.exec(`create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
    create schema auth; grant usage on schema auth to authenticated;
    create table auth.users(id uuid primary key, email text, email_confirmed_at timestamptz, phone text, phone_confirmed_at timestamptz);
    create table auth.mfa_factors(user_id uuid, status text);
    create function auth.jwt() returns jsonb language sql stable as $$ select nullif(current_setting('request.jwt.claims',true),'')::jsonb $$;
    create function auth.uid() returns uuid language sql stable as $$ select (auth.jwt()->>'sub')::uuid $$;
    create table public.profiles(id uuid primary key, full_name text, country text, kyc_level text default 'basic');
    create table public.stellar_accounts(user_id uuid);
    insert into auth.users(id) values ('${ana}'), ('${ben}');
    insert into public.profiles(id) values ('${ana}');`);
  for (const name of ['20261225120000_find_person', '20261226150000_usernames', '20261226170000_identity_checks', '20261226170000_identity_checks',
    '20261226210000_identity_check_problems', '20261226210000_identity_check_problems'])
    await db.exec(await readFile(new URL(`../../supabase/migrations/${name}.sql`, import.meta.url), 'utf8'));
});
after(() => db?.close());

test('a result reaches only its owner and never marks the profile as verified', async () => {
  assert.equal(await mine(ana), null);
  assert.equal(await value('select public.identity_check_started($1,$2)', [ana, first]), true);
  assert.equal(await value('select public.identity_check_started($1,$2)', [ana, first]), true);
  assert.equal(await value('select public.identity_check_started($1,$2)', [ben, first]), false);
  assert.equal(await mine(ana), 'started');
  assert.equal(await result(ben, first, 'approved', '2026-12-26T10:00:00Z'), false);
  assert.equal(await result(ana, second, 'approved', '2026-12-26T10:00:00Z'), false);
  assert.equal(await result(ana, first, 'approved', '2026-12-26T10:00:00Z'), true);
  assert.equal(await mine(ana), 'approved');
  assert.equal(await mine(ben), null);
  assert.equal(await value('select kyc_level from public.profiles'), 'basic');
});

test('an older message does not replace a newer result', async () => {
  assert.equal(await result(ana, first, 'started', '2026-12-26T09:00:00Z'), false);
  assert.equal(await mine(ana), 'approved');
});

test('keeps the problems of the newest result only', async () => {
  const save = (at, problems) => value('select public.identity_check_result($1,$2,$3,$4,$5)', [ana, first, 'declined', at, problems]);
  const details = () => mine(ana, {}, 'my_identity_check_details');
  assert.equal(await save('2026-12-26T11:00:00Z', ['id', 'address']), true);
  assert.deepEqual(await details(), { state: 'declined', problems: ['address', 'id'] });
  assert.equal(await save('2026-12-26T10:30:00Z', ['phone']), false);
  assert.deepEqual((await details()).problems, ['address', 'id']);
  await assert.rejects(save('2026-12-26T12:00:00Z', ['lists']), /check constraint/);
  assert.equal(await result(ana, first, 'approved', '2026-12-26T12:00:00Z'), true); // Without problems, as the older server asks.
  assert.deepEqual(await details(), { state: 'approved', problems: [] });
  assert.equal(await mine(ben, {}, 'my_identity_check_details'), null);
});

test('the latest check counts', async () => {
  await value('select public.identity_check_started($1,$2)', [ana, second]);
  assert.equal(await mine(ana), 'started');
});

test('live results cannot be stored yet', async () => {
  await assert.rejects(db.query(`insert into identity_checks.sessions(session_id, owner, environment) values ('${id(7)}','${ana}','live')`), /check constraint/);
});

test('browsers cannot write, read the tables or skip the sign-in code', async () => {
  for (const role of ['anon', 'authenticated']) {
    await db.exec(`set role ${role}`);
    try {
      for (const sql of ['select * from identity_checks.sessions', 'select * from identity_checks.problems', `select public.identity_check_attempt('${ana}')`,
        `select public.identity_check_started('${ana}','${id(6)}')`, `select public.identity_check_result('${ana}','${second}','approved',now())`])
        await assert.rejects(db.query(sql), /permission denied/);
    } finally { await db.exec('reset role'); }
  }
  await db.exec(`insert into auth.mfa_factors values ('${ben}','verified')`);
  await assert.rejects(mine(ben), /Not signed in/);
  assert.equal(await mine(ben, { aal: 'aal2' }), null);
});

test('limits how often one person can start', async () => {
  for (let i = 0; i < 20; i++) assert.equal(await value('select public.identity_check_attempt($1)', [ben]), true);
  assert.equal(await value('select public.identity_check_attempt($1)', [ben]), false);
  assert.equal(await value('select public.identity_check_attempt($1)', [ana]), true);
});

test('accepts only messages signed with our secret, byte for byte', async () => {
  const body = new TextEncoder().encode('{"status":"Approved","name":"Çelik"}');
  const signature = createHmac('sha256', 'secret').update(body).digest('hex');
  assert.equal(await isSigned(body, signature, 'secret'), true);
  assert.equal(await isSigned(new TextEncoder().encode('{"status":"Declined"}'), signature, 'secret'), false);
  for (const [given, secret] of [[signature, 'other'], [signature, ''], [null, 'secret'], ['zz', 'secret'], [signature.slice(2), 'secret']])
    assert.equal(await isSigned(body, given, secret), false);
});

test('reads fresh test news and ignores everything else', () => {
  const now = 1798311277;
  const message = { webhook_type: 'status.updated', environment: 'sandbox', session_id: first, vendor_data: ana, status: 'Approved', created_at: now - 9000, timestamp: now };
  const read = change => readNews({ ...message, ...change }, now * 1000);
  assert.deepEqual(read({}), { owner: ana, session: first });
  assert.deepEqual(read({ timestamp: now - 300 }), { owner: ana, session: first });
  for (const change of [{ environment: 'live' }, { environment: undefined }, { vendor_data: 'x' }, { session_id: null }, { webhook_type: 'data.updated' },
    { timestamp: now - 301 }, { timestamp: now + 301 }, { timestamp: NaN }, { timestamp: String(now) }, { timestamp: undefined }])
    assert.equal(read(change), null, JSON.stringify(change));
  assert.equal(readNews(null), null);
});

const checks = ['id_verifications', 'liveness_checks', 'face_matches', 'phone_verifications', 'poa_verifications', 'aml_screenings'];
const full = Object.fromEntries(checks.map(name => [name, [{ status: 'Approved' }]]));
let sent;
const ask = (change, status = 200) => askAnswer('key', { owner: ana, session: first }, async (url, init) => {
  sent = { url, ...init };
  return new Response(JSON.stringify({ session_id: first, vendor_data: ana, status: 'Approved', ...full, ...change }), { status });
});

test('takes the state from the provider, not from the message', async () => {
  assert.deepEqual(await ask({}), { state: 'approved', problems: [] });
  assert.equal(sent.url, `https://verification.didit.me/v3/session/${first}/decision/`);
  assert.equal(sent.headers['x-api-key'], 'key');
  for (const [status, state] of [['Not Started', 'started'], ['Resubmitted', 'started'], ['In Review', 'checking'], ['Declined', 'declined'],
    ['Kyc Expired', 'closed'], ['KYC Expired', 'closed']]) assert.equal((await ask({ status })).state, state);
  assert.equal(await ask({}, 404), null);
  for (const change of [{ vendor_data: ben }, { session_id: second }, { status: 'constructor' }, { status: null }]) await assert.rejects(ask(change));
  await assert.rejects(ask({}, 401), /401/);
});

test('an approval counts only if every check ran', async () => {
  for (const name of checks) for (const value of [null, undefined, [], [null], [{ status: 'Not Finished' }]])
    assert.equal((await ask({ [name]: value })).state, 'checking', name);
  assert.equal((await ask({ poa_verifications: [{ status: 'Declined' }] })).state, 'approved'); // A reviewer decided.
});

test('names the failed parts, but never a match on the official lists', async () => {
  const declined = [{ status: 'Declined' }];
  assert.deepEqual((await ask({ status: 'Declined', liveness_checks: declined, face_matches: declined, poa_verifications: declined })).problems, ['face', 'address']);
  assert.deepEqual(await ask({ status: 'Declined', aml_screenings: declined }), { state: 'declined', problems: [] });
  assert.deepEqual(await ask({ status: 'In Review', aml_screenings: [{ status: 'In Review' }], poa_verifications: declined }), { state: 'checking', problems: [] });
});

test('opens a check in test mode and trusts only the provider\'s own page', async () => {
  const settings = { apiKey: 'key', workflow: 'flow', returnTo: 'https://alprax.example/kyc' };
  let sent;
  const answer = (body, status = 201) => async (url, init) => { sent = { url, ...init, body: JSON.parse(init.body) }; return new Response(JSON.stringify(body), { status }); };
  const url = 'https://verify.didit.me/session/abc';
  assert.deepEqual(await openCheck(settings, ana, answer({ session_id: first, url })), { session: first, url });
  assert.equal(sent.headers['x-api-key'], 'key');
  assert.deepEqual(sent.body, { workflow_id: 'flow', vendor_data: ana, callback: settings.returnTo, sandbox_scenario: 'approve' });
  for (const bad of ['http://verify.didit.me/x', 'https://didit.me.evil.example/', 'https://evildidit.me/', 'javascript:alert(1)', null])
    await assert.rejects(openCheck(settings, ana, answer({ session_id: first, url: bad })), /Unexpected/);
  await assert.rejects(openCheck(settings, ana, answer({}, 400)), /400/);
});
