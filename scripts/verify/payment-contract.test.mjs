import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

// No database URL, environment credentials, extensions, historical SQL or persistent directory.
let db;
const attempt = '11111111-1111-4111-8111-111111111111';
const owner = '22222222-2222-4222-8222-222222222222';
const other = '33333333-3333-4333-8333-333333333333';
const evidence = [attempt, owner, 'pi_fixture', 'cus_fixture', 1050, 1050, 'usd', 'succeeded'];
const call = 'select payment_contract.confirm_provider_payment($1,$2,$3,$4,$5,$6,$7,$8) as id';
before(async () => {
  db = new PGlite();
  await db.exec(await readFile(new URL('./fixtures/payment-contract.sql', import.meta.url), 'utf8'));
});
after(async () => { await db?.close(); });
beforeEach(async () => {
  await db.exec("RESET ROLE; RESET contract.user_id; TRUNCATE payment_contract.funding, payment_contract.attempts;");
  await db.query(`insert into payment_contract.attempts(id,owner_id,provider_id,customer_id,amount_minor,currency)
    values ($1,$2,$3,$4,$5,$6)`, [attempt, owner, 'pi_fixture', 'cus_fixture', 1050, 'usd']);
});
async function backend(values = evidence) {
  await db.exec('SET ROLE contract_backend');
  try { return (await db.query(call, values)).rows[0].id; }
  finally { await db.exec('RESET ROLE'); }
}
async function snapshot() {
  const state = (await db.query('select state from payment_contract.attempts where id=$1', [attempt])).rows[0].state;
  const count = (await db.query('select count(*)::int as n from payment_contract.funding')).rows[0].n;
  return { state, count };
}
test('provider confirmation records pending funding once and returns the same ID on retry', async () => {
  const first = await backend();
  assert.equal(await backend(), first);
  assert.deepEqual(await snapshot(), { state: 'confirmed', count: 1 });
  const f = (await db.query('select * from payment_contract.funding')).rows[0];
  assert.equal(f.state, 'pending_settlement');
  assert.equal(f.owner_id, owner);
  assert.equal(Number(f.amount_minor), 1050);
});
for (const [index, value] of [[1, other], [2, 'pi_other'], [3, 'cus_other'], [4, 100], [5, 100], [6, 'eur'], [7, 'processing'], [1, null], [2, null], [3, null], [4, null], [5, null], [6, null], [7, null]]) {
  test(`rejects mismatched/null evidence at field ${index}: ${value}`, async () => {
    const values = [...evidence]; values[index] = value;
    await assert.rejects(backend(values), /evidence mismatch/);
    assert.deepEqual(await snapshot(), { state: 'created', count: 0 });
  });
}
test('conflicting retry is rejected even after successful confirmation', async () => {
  await backend();
  const values = [...evidence]; values[5] = 999;
  await assert.rejects(backend(values), /evidence mismatch/);
  assert.deepEqual(await snapshot(), { state: 'confirmed', count: 1 });
});
test('cannot reuse a provider ID for a different attempt', async () => {
  await assert.rejects(db.query(`insert into payment_contract.attempts(id,owner_id,provider_id,customer_id,amount_minor,currency)
    values ($1,$2,'pi_fixture','cus_fixture',1050,'usd')`, [other, owner]), /unique constraint/);
});
test('canceled attempts cannot transition back to confirmed', async () => {
  await db.exec("update payment_contract.attempts set state='canceled'");
  await assert.rejects(backend(), /Invalid payment transition/);
  assert.deepEqual(await snapshot(), { state: 'canceled', count: 0 });
});
test('failure after funding insertion rolls back both tables', async () => {
  await db.exec(`create function payment_contract.test_fail_update() returns trigger language plpgsql as $$
    begin raise exception 'Injected update failure'; end; $$;
    create trigger fail_update before update on payment_contract.attempts
    for each row execute function payment_contract.test_fail_update();`);
  try {
    await assert.rejects(backend(), /Injected update failure/);
    assert.deepEqual(await snapshot(), { state: 'created', count: 0 });
  } finally {
    await db.exec('drop trigger fail_update on payment_contract.attempts; drop function payment_contract.test_fail_update();');
  }
});
test('browser cannot execute privileged RPC or write authoritative rows', async () => {
  await db.exec('SET ROLE contract_browser');
  try {
    await assert.rejects(db.query(call, evidence), /permission denied/);
    await assert.rejects(db.exec("update payment_contract.attempts set amount_minor=1"), /permission denied/);
    await assert.rejects(db.exec('delete from payment_contract.funding'), /permission denied/);
    await assert.rejects(db.query(`insert into payment_contract.funding(attempt_id,owner_id,amount_minor,currency)
      values ($1,$2,1050,'usd')`, [attempt, owner]), /permission denied/);
  } finally { await db.exec('RESET ROLE'); }
});
test('browser reads are isolated by authenticated owner claim', async () => {
  await backend();
  await db.exec('SET ROLE contract_browser');
  try {
    await db.query("select set_config('contract.user_id',$1,false)", [other]);
    assert.equal((await db.query('select * from payment_contract.attempts')).rows.length, 0);
    assert.equal((await db.query('select * from payment_contract.funding')).rows.length, 0);
    await db.query("select set_config('contract.user_id',$1,false)", [owner]);
    assert.equal((await db.query('select * from payment_contract.funding')).rows.length, 1);
  } finally { await db.exec('RESET ROLE'); }
});
test('database constraints reject nonpositive amounts and non-USD funding attempts', async () => {
  await assert.rejects(db.exec('update payment_contract.attempts set amount_minor=0'), /check constraint/);
  await assert.rejects(db.exec("update payment_contract.attempts set currency='jpy'"), /check constraint/);
});
for (const id of [null, other]) {
  test(`unknown attempt rejects: ${id}`, async () => {
    const values = [...evidence]; values[0] = id;
    await assert.rejects(backend(values), /Unknown payment attempt/);
  });
}
test('confirmed attempt without funding fails closed', async () => {
  await db.exec("update payment_contract.attempts set state='confirmed'");
  await assert.rejects(backend(), /Missing confirmed funding/);
  assert.equal((await snapshot()).count, 0);
});
test('inconsistent existing funding cannot be accepted as an idempotent retry', async () => {
  await backend();
  await db.query('update payment_contract.funding set owner_id=$1, amount_minor=1', [other]);
  await assert.rejects(backend(), /Inconsistent existing funding/);
});
test('browser without a claim sees no attempts or funding', async () => {
  await backend();
  await db.exec('SET ROLE contract_browser');
  try {
    assert.equal((await db.query('select * from payment_contract.attempts')).rows.length, 0);
    assert.equal((await db.query('select * from payment_contract.funding')).rows.length, 0);
  } finally { await db.exec('RESET ROLE'); }
});
test('backend can use only the RPC, not mutate attempts directly', async () => {
  await db.exec('SET ROLE contract_backend');
  try {
    await assert.rejects(db.exec('update payment_contract.attempts set amount_minor=1'), /permission denied/);
  } finally { await db.exec('RESET ROLE'); }
});
