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
  await db.exec("RESET ROLE; RESET contract.user_id; TRUNCATE payment_contract.funding, payment_contract.attempts, payment_contract.customer_mappings;");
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

async function privileged(query, values) {
  await db.exec('SET ROLE contract_backend');
  try { return (await db.query(query, values)).rows[0].id; }
  finally { await db.exec('RESET ROLE'); }
}
const reserveSql = 'select payment_contract.reserve_attempt($1,$2,$3,$4,$5) as id';
const bindSql = 'select payment_contract.bind_provider_attempt($1,$2,$3,$4,$5,$6) as id';
const request = [owner, 'request-fixture', 'cus_fixture', 1050, 'usd'];
test('reservation survives caller retry and provider binding completes the same attempt', async () => {
  const id = await privileged(reserveSql, request);
  assert.equal(await privileged(reserveSql, request), id);
  const row = (await db.query('select * from payment_contract.attempts where id=$1', [id])).rows[0];
  assert.equal(row.provider_id, null);
  assert.equal(row.state, 'reserved');
  const binding = [id, owner, 'pi_new', 'cus_fixture', 1050, 'usd'];
  assert.equal(await privileged(bindSql, binding), id);
  assert.equal(await privileged(bindSql, binding), id);
  assert.equal(await privileged(reserveSql, request), id);
  const values = [...evidence]; values[0] = id; values[2] = 'pi_new';
  await backend(values);
  assert.equal(await privileged(bindSql, binding), id);
  assert.equal((await db.query('select state from payment_contract.attempts where id=$1', [id])).rows[0].state, 'confirmed');
});
test('the same request key is scoped to its authenticated owner', async () => {
  const one = await privileged(reserveSql, request);
  const two = await privileged(reserveSql, [other, ...request.slice(1)]);
  assert.notEqual(one, two);
});
for (const [index, value] of [[2, 'cus_changed'], [3, 999]]) {
  test(`reusing a key with changed field ${index} rejects`, async () => {
    await privileged(reserveSql, request);
    const changed = [...request]; changed[index] = value;
    await assert.rejects(privileged(reserveSql, changed), /input mismatch/);
  });
}
for (const [index, value] of [[0, null], [1, null], [1, '  '], [1, 'x'.repeat(129)], [2, null], [3, null], [3, 0], [4, null], [4, 'eur']]) {
  test(`invalid reservation field ${index} rejects (${String(value).slice(0, 15)})`, async () => {
    const changed = [...request]; changed[index] = value;
    await assert.rejects(privileged(reserveSql, changed), /Invalid attempt request/);
  });
}
test('unbound reservation cannot create funding even with null provider evidence', async () => {
  const id = await privileged(reserveSql, request);
  const values = [...evidence]; values[0] = id; values[2] = null;
  await assert.rejects(backend(values), /Invalid payment transition/);
  assert.equal((await db.query('select count(*)::int as n from payment_contract.funding')).rows[0].n, 0);
});
test('provider binding rejects ownership mismatch, provider reuse and reassignment', async () => {
  const id = await privileged(reserveSql, request);
  await assert.rejects(privileged(bindSql, [id, other, 'pi_new', 'cus_fixture', 1050, 'usd']), /binding mismatch/);
  await assert.rejects(privileged(bindSql, [id, owner, 'pi_fixture', 'cus_fixture', 1050, 'usd']), /unique constraint/);
  assert.equal((await db.query('select state from payment_contract.attempts where id=$1', [id])).rows[0].state, 'reserved');
  await privileged(bindSql, [id, owner, 'pi_new', 'cus_fixture', 1050, 'usd']);
  await assert.rejects(privileged(bindSql, [id, owner, 'pi_changed', 'cus_fixture', 1050, 'usd']), /binding conflict/);
});
test('canceled reservation cannot be revived by reserve or binding', async () => {
  const id = await privileged(reserveSql, request);
  await db.query("update payment_contract.attempts set state='canceled' where id=$1", [id]);
  await assert.rejects(privileged(reserveSql, request), /Canceled attempt/);
  await assert.rejects(privileged(bindSql, [id, owner, 'pi_new', 'cus_fixture', 1050, 'usd']), /Invalid binding transition/);
});
test('browser cannot reserve or bind provider attempts', async () => {
  await db.exec('SET ROLE contract_browser');
  try {
    await assert.rejects(db.query(reserveSql, request), /permission denied/);
    await assert.rejects(db.query(bindSql, [attempt, owner, 'pi_new', 'cus_fixture', 1050, 'usd']), /permission denied/);
  } finally { await db.exec('RESET ROLE'); }
});
for (const [index, value] of [[1, null], [2, null], [2, ' '], [3, 'cus_wrong'], [4, 999], [5, 'eur']]) {
  test(`invalid binding evidence at field ${index} rejects`, async () => {
    const id = await privileged(reserveSql, request);
    const binding = [id, owner, 'pi_new', 'cus_fixture', 1050, 'usd'];
    binding[index] = value;
    await assert.rejects(privileged(bindSql, binding), /binding mismatch/);
    const row = (await db.query('select state,provider_id from payment_contract.attempts where id=$1', [id])).rows[0];
    assert.deepEqual(row, { state: 'reserved', provider_id: null });
  });
}
test('backend recovery read returns persisted fields only for the supplied owner', async () => {
  const id = await privileged(reserveSql, request);
  await db.exec('SET ROLE contract_backend');
  try {
    const rows = (await db.query('select * from payment_contract.read_attempt($1,$2)', [id, owner])).rows;
    assert.equal(rows.length, 1);
    assert.equal(rows[0].id, id);
    assert.equal(rows[0].state, 'reserved');
    assert.ok(Number.isFinite(new Date(rows[0].created_at).getTime()));
    assert.equal((await db.query('select * from payment_contract.read_attempt($1,$2)', [id, other])).rows.length, 0);
  } finally { await db.exec('RESET ROLE'); }
  await db.exec('SET ROLE contract_browser');
  try {
    await assert.rejects(db.query('select * from payment_contract.read_attempt($1,$2)', [id, owner]), /permission denied/);
  } finally { await db.exec('RESET ROLE'); }
});
test('customer mappings are unique and unreadable/unwritable by browsers', async () => {
  await db.query("insert into payment_contract.customer_mappings(owner_id,customer_id,provider_account_id,livemode) values ($1,$2,'acct_fixture',false)", [owner, 'cus_fixture']);
  await assert.rejects(db.query("insert into payment_contract.customer_mappings(owner_id,customer_id,provider_account_id,livemode) values ($1,$2,'acct_fixture',false)", [other, 'cus_fixture']), /unique constraint/);
  await db.exec('SET ROLE contract_browser');
  try {
    await assert.rejects(db.query('select * from payment_contract.resolve_customer($1)', [owner]), /permission denied/);
    await assert.rejects(db.exec('select * from payment_contract.customer_mappings'), /permission denied/);
    await assert.rejects(db.exec("update payment_contract.customer_mappings set customer_id='cus_other'"), /permission denied/);
  } finally { await db.exec('RESET ROLE'); }
  await db.exec('SET ROLE contract_backend');
  try {
    assert.deepEqual((await db.query('select * from payment_contract.resolve_customer($1)', [owner])).rows,
      [{ owner_id: owner, customer_id: 'cus_fixture', provider_account_id: 'acct_fixture', livemode: false }]);
    assert.equal((await db.query('select * from payment_contract.resolve_customer($1)', [other])).rows.length, 0);
    await assert.rejects(db.exec("update payment_contract.customer_mappings set customer_id='cus_other'"), /permission denied/);
  } finally { await db.exec('RESET ROLE'); }
});
async function provision(mappedOwner = owner, customer = 'cus_fixture') {
  await db.exec('SET ROLE contract_provisioner');
  try { return (await db.query("select payment_contract.register_customer_mapping($1,$2,'acct_fixture',false) as id", [mappedOwner, customer])).rows[0].id; }
  finally { await db.exec('RESET ROLE'); }
}
test('provisioning retries retain the mapping and conflicting replacements fail', async () => {
  assert.equal(await provision(), 'cus_fixture');
  assert.equal(await provision(), 'cus_fixture');
  await assert.rejects(provision(owner, 'cus_replacement'), /mapping conflict/);
  await assert.rejects(provision(other), /unique constraint/);
  assert.deepEqual((await db.query('select * from payment_contract.customer_mappings')).rows,
    [{ owner_id: owner, customer_id: 'cus_fixture', provider_account_id: 'acct_fixture', livemode: false }]);
});
for (const role of ['contract_browser', 'contract_backend']) {
  test(`${role} cannot provision customer mappings`, async () => {
    await db.exec(`SET ROLE ${role}`);
    try {
      await assert.rejects(db.query("select payment_contract.register_customer_mapping($1,$2,'acct_fixture',false)", [owner, 'cus_fixture']), /permission denied/);
    } finally { await db.exec('RESET ROLE'); }
  });
}
test('provisioner cannot directly mutate or read mapping rows', async () => {
  await provision();
  await db.exec('SET ROLE contract_provisioner');
  try {
    await assert.rejects(db.exec("update payment_contract.customer_mappings set customer_id='cus_other'"), /permission denied/);
    await assert.rejects(db.exec('delete from payment_contract.customer_mappings'), /permission denied/);
    await assert.rejects(db.exec('select * from payment_contract.customer_mappings'), /permission denied/);
  } finally { await db.exec('RESET ROLE'); }
});
for (const [mappedOwner, customer] of [[null, 'cus_fixture'], [owner, null], [owner, ''], [owner, 'not-a-customer']]) {
  test(`invalid provisioning request rejects (${mappedOwner},${customer})`, async () => {
    await assert.rejects(provision(mappedOwner, customer), /Invalid customer mapping/);
    assert.equal((await db.query('select count(*)::int as n from payment_contract.customer_mappings')).rows[0].n, 0);
  });
}
for (const [account, live] of [['acct_other', false], ['acct_fixture', true], [null, false], ['acct_fixture', null]]) {
  test(`registration refuses context change or missing context: ${account}/${live}`, async () => {
    await provision();
    await db.exec('SET ROLE contract_provisioner');
    try {
      await assert.rejects(db.query('select payment_contract.register_customer_mapping($1,$2,$3,$4)',
        [owner, 'cus_fixture', account, live]), /mapping conflict|Invalid customer mapping/);
    } finally { await db.exec('RESET ROLE'); }
    const row = (await db.query('select * from payment_contract.customer_mappings')).rows[0];
    assert.equal(row.provider_account_id, 'acct_fixture');
    assert.equal(row.livemode, false);
  });
}
