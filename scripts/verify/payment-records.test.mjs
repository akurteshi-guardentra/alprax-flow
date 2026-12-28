import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { orderPaymentArgs, PaymentMismatchError } from '../../supabase/functions/_shared/order-payment-evidence.ts';

// Runs the real table, policy and payment-record migrations in a throwaway
// in-memory database, and the real confirm-payment handler with stubbed network clients.
const root = new URL('../../supabase/', import.meta.url);
const migration = name => readFile(new URL(`migrations/${name}`, root), 'utf8');
const owner = '11111111-1111-4111-8111-111111111111';
const other = '22222222-2222-4222-8222-222222222222';
const order = '33333333-3333-4333-8333-333333333333';
const secondOrder = '55555555-5555-4555-8555-555555555555';
const provider = 'pi_fixture1234567';
const tables = ['orders', 'payment_intents', 'funding_transactions'];
let db, records, handler, temp, state;

const intent = (changes = {}) => ({
  id: provider, amount: 1050, amount_received: 1050, currency: 'usd', status: 'succeeded',
  metadata: { user_id: owner }, payment_method_types: ['card'],
  latest_charge: { paid: true, refunded: false, amount_refunded: 0, disputed: false }, ...changes,
});
const argNames = ['p_order', 'p_owner', 'p_provider', 'p_amount', 'p_received', 'p_currency', 'p_status', 'p_method'];
async function record(changes = {}) {
  const args = { ...orderPaymentArgs(owner, order, provider, intent()), ...changes };
  const result = await db.query('select public.record_order_payment($1,$2,$3,$4,$5,$6,$7,$8) as status', argNames.map(n => args[n]));
  return result.rows[0].status;
}
const rows = async table => (await db.query(`select * from public.${table} order by id`)).rows;
async function as(role, user, run) {
  await db.exec('BEGIN');
  try {
    await db.query("select set_config('request.jwt.claim.sub',$1,true)", [user ?? '']);
    await db.exec(`set local role ${role}`);
    return await run();
  } finally { await db.exec('ROLLBACK'); }
}
const post = (body, token = 'valid') => handler(new Request('https://local.test/confirm-payment', {
  method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: JSON.stringify(body),
}));

before(async () => {
  db = new PGlite();
  await db.exec(`create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
    create schema auth; create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    grant usage on schema auth, public to anon, authenticated, service_role;
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
    alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;`);
  await db.exec(await migration('20250623211021-0063bba0-7bf6-4223-8c7d-19116d717475.sql'));
  await db.exec(await migration('20250717203407-32f8a9b0-6ad9-4331-898c-03c597e92d6e.sql'));
  // Stands in for the admin policy, whose own migration needs unrelated tables.
  await db.exec(`create policy "Admin orders access" on public.orders for all to authenticated
    using (current_setting('fixture.admin',true)='yes') with check (current_setting('fixture.admin',true)='yes');`);
  records = await migration('20261224210000_server_owned_payment_records.sql');
  await db.exec(records);
  await db.exec(records); // Applying twice must be harmless.

  globalThis.__paymentTest = {
    serve: fn => { handler = fn; },
    Stripe: class { paymentIntents = { retrieve: async (id, options) => {
      assert.deepEqual(options, { expand: ['latest_charge'] });
      return state.intent;
    } }; },
    createClient: () => ({
      auth: { getUser: async token => token === 'valid'
        ? { data: { user: { id: state.user } }, error: null } : { data: { user: null }, error: new Error('no') } },
      rpc: async (name, args) => {
        assert.equal(name, 'record_order_payment');
        if (state.rpcError) return { data: null, error: state.rpcError };
        await db.exec('BEGIN; set local role service_role');
        try {
          const result = await db.query('select public.record_order_payment($1,$2,$3,$4,$5,$6,$7,$8) as status', argNames.map(n => args[n]));
          await db.exec('COMMIT');
          return { data: result.rows[0].status, error: null };
        } catch (error) { await db.exec('ROLLBACK'); return { data: null, error }; }
      },
    }),
  };
  globalThis.Deno = { env: { get: () => 'fixture' } };
  let source = await readFile(new URL('functions/confirm-payment/index.ts', root), 'utf8');
  for (const [pattern, replacement] of [
    [/^import \{ serve \} from "https:.*$/m, 'const { serve, Stripe, createClient } = globalThis.__paymentTest;'],
    [/^import Stripe from "https:.*$/m, ''],
    [/^import \{ createClient \} from "https:.*$/m, ''],
    ['"../_shared/order-payment-evidence.ts"', JSON.stringify(new URL('functions/_shared/order-payment-evidence.ts', root).href)],
    ['"../_shared/second-step.ts"', JSON.stringify(new URL('functions/_shared/second-step.ts', root).href)],
  ]) {
    const next = source.replace(pattern, replacement);
    assert.notEqual(next, source, 'confirm-payment imports changed');
    source = next;
  }
  temp = await mkdtemp(path.join(tmpdir(), 'alprax-confirm-'));
  await writeFile(path.join(temp, 'index.ts'), source);
  await import(pathToFileURL(path.join(temp, 'index.ts')).href);
  assert.equal(typeof handler, 'function');
});
after(async () => {
  await db?.close();
  if (temp) await rm(temp, { recursive: true, force: true });
  delete globalThis.__paymentTest; delete globalThis.Deno;
});
beforeEach(async () => {
  state = { intent: intent(), user: owner, rpcError: null };
  await db.exec('truncate public.funding_transactions, public.payment_intents, public.orders, auth.users cascade');
  await db.query('insert into auth.users values ($1),($2)', [owner, other]);
  await db.query("insert into public.orders(id,user_id,stripe_session_id,amount) values ($1,$2,$3,1050)", [order, owner, provider]);
  await db.query("insert into public.orders(id,user_id,stripe_session_id,amount) values ($1,$2,'pi_second12345678',99900)", [secondOrder, owner]);
});

test('browser roles can read their own payment records but not write any', async () => {
  await record();
  for (const table of tables) {
    const seen = await as('authenticated', owner, () => rows(table));
    assert.ok(seen.length > 0, table);
    assert.equal((await as('authenticated', other, () => rows(table))).length, 0);
    assert.equal((await as('anon', null, () => rows(table))).length, 0);
  }
  const writes = [
    "update public.orders set status='paid'", 'delete from public.orders',
    `insert into public.orders(user_id,amount,status) values ('${owner}',1,'paid')`,
    "update public.payment_intents set status='succeeded'",
    `insert into public.payment_intents(user_id,stripe_payment_intent_id,amount) values ('${owner}','pi_x',1)`,
    'update public.funding_transactions set amount_usd=1000000',
    `insert into public.funding_transactions(user_id,amount_usd,status) values ('${owner}',1000000,'completed')`,
    'truncate public.funding_transactions',
  ];
  for (const role of ['anon', 'authenticated']) for (const sql of writes) {
    await assert.rejects(as(role, owner, () => db.exec(sql)), error => error.code === '42501', `${role}: ${sql}`);
  }
});
test('writes stay closed if grants return, for ordinary and admin users', async () => {
  await db.exec('grant insert, update, delete on public.orders, public.payment_intents, public.funding_transactions to anon, authenticated');
  try {
    for (const admin of ['no', 'yes']) {
      const changed = await as('authenticated', owner, async () => {
        await db.query("select set_config('fixture.admin',$1,true)", [admin]);
        return (await db.query("update public.orders set status='paid' returning id")).rows.length;
      });
      assert.equal(changed, 0);
      await assert.rejects(as('authenticated', owner, async () => {
        await db.query("select set_config('fixture.admin',$1,true)", [admin]);
        await db.query("insert into public.orders(user_id,amount) values ($1,1)", [owner]);
      }), error => error.code === '42501');
    }
  } finally { await db.exec(records); }
});
test('only the backend role can call the recording function', async () => {
  for (const role of ['anon', 'authenticated'])
    await assert.rejects(as(role, owner, () => record()), error => error.code === '42501');
  assert.equal(await as('service_role', null, () => record()), 'paid');
});
test('a payment is recorded once, however often it is confirmed', async () => {
  for (let i = 0; i < 3; i++) assert.equal(await record(), 'paid');
  const funding = await rows('funding_transactions');
  assert.equal(funding.length, 1);
  assert.equal(Number(funding[0].amount_usd), 10.5);
  assert.equal(funding[0].status, 'pending_settlement');
  assert.equal(funding[0].completed_at, null);
  assert.equal((await rows('payment_intents')).length, 1);
  // A stale status must not undo it.
  assert.equal(await record({ p_status: 'processing' }), 'paid');
});
for (const [name, changes] of Object.entries({
  'another order': { p_order: secondOrder }, 'another owner': { p_owner: other }, 'another payment': { p_provider: 'pi_other1234567' },
  'another amount': { p_amount: 1, p_received: 1 }, 'a partial payment': { p_received: 1 }, 'another currency': { p_currency: 'eur' },
  'an unknown order': { p_order: other }, 'a missing owner': { p_owner: null },
})) test(`${name} is rejected without writing`, async () => {
  await assert.rejects(record(changes), error => error.code === 'P0001');
  assert.equal((await rows('funding_transactions')).length, 0);
  assert.equal((await rows('payment_intents')).length, 0);
  assert.ok((await rows('orders')).every(row => row.status === 'pending'));
});
test('unfinished payments update the order and create no funding', async () => {
  for (const [status, expected] of [['processing', 'processing'], ['requires_payment_method', 'payment_failed'], ['canceled', 'canceled'], ['requires_action', 'pending']])
    assert.equal(await record({ p_status: status, p_received: 0 }), expected);
  assert.equal((await rows('funding_transactions')).length, 0);
});
test('an earlier untrusted "paid" status is corrected from provider evidence', async () => {
  await db.query("update public.orders set status='paid' where id=$1", [order]);
  assert.equal(await record({ p_status: 'requires_payment_method', p_received: 0 }), 'payment_failed');
});
test('a conflicting existing payment or funding row stops the whole write', async () => {
  await db.query("insert into public.payment_intents(user_id,stripe_payment_intent_id,amount) values ($1,$2,1)", [owner, provider]);
  await assert.rejects(record(), error => error.code === 'P0001');
  await db.exec('update public.payment_intents set amount=1050');
  await db.query('insert into public.funding_transactions(user_id,payment_intent_id,amount_usd) select $1,id,999 from public.payment_intents', [owner]);
  await assert.rejects(record(), error => error.code === 'P0001');
  assert.equal((await db.query('select status from public.orders where id=$1', [order])).rows[0].status, 'pending');
});
test('provider evidence is checked before it reaches the database', () => {
  const charge = intent().latest_charge;
  for (const changes of [
    { id: 'pi_other1234567' }, { metadata: {} }, { metadata: { user_id: other } }, { amount: 0 }, { amount: 10.5 },
    { amount_received: undefined }, { amount_received: 1 }, { currency: null }, { status: undefined },
    { latest_charge: null }, { latest_charge: 'ch_unexpanded' }, { latest_charge: { ...charge, refunded: true } },
    { latest_charge: { ...charge, amount_refunded: 1 } }, { latest_charge: { ...charge, disputed: true } }, { latest_charge: { ...charge, paid: false } },
  ]) assert.throws(() => orderPaymentArgs(owner, order, provider, intent(changes)), PaymentMismatchError, JSON.stringify(changes));
  assert.throws(() => orderPaymentArgs(owner, order, provider, null), PaymentMismatchError);
});
test('confirm-payment records a matching payment and is safe to repeat', async () => {
  for (let i = 0; i < 2; i++) {
    const response = await post({ paymentIntentId: provider, orderId: order });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { success: true, status: 'succeeded', orderId: order, amount: 10.5, currency: 'usd' });
  }
  assert.equal((await rows('funding_transactions')).length, 1);
});
test('confirm-payment refuses payments that do not belong to the order or user', async () => {
  assert.equal((await post({ paymentIntentId: provider, orderId: secondOrder })).status, 409);
  state.intent = intent({ metadata: { user_id: other } });
  assert.equal((await post({ paymentIntentId: provider, orderId: order })).status, 409);
  state.intent = intent(); state.user = other;
  assert.equal((await post({ paymentIntentId: provider, orderId: order })).status, 409);
  assert.equal((await post({ paymentIntentId: provider, orderId: order }, 'bad')).status, 401);
  assert.equal((await rows('funding_transactions')).length, 0);
});
test('confirm-payment reports a database outage as retryable, never as success', async () => {
  state.rpcError = { code: '57P01', message: 'private detail' };
  const response = await post({ paymentIntentId: provider, orderId: order });
  assert.equal(response.status, 500);
  assert.ok(!(await response.text()).includes('private detail'));
});
test('new payments can only be created in the currency funding is recorded in', async () => {
  const source = await readFile(new URL('functions/create-payment-intent/index.ts', root), 'utf8');
  assert.match(source, /const ALLOWED_CURRENCIES = \['usd'\];/);
});
