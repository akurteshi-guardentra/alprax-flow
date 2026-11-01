import { classifyLegacyAssociation } from '../../supabase/functions/_shared/legacy-payment-association.ts';
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

// Reproduce schema gaps, not a migration or live-handler test. Only the three
// reviewed CREATE TABLE statements are extracted; no policies, jobs or functions run.
const owner = '11111111-1111-4111-8111-111111111111';
const other = '22222222-2222-4222-8222-222222222222';
const order = '33333333-3333-4333-8333-333333333333';
const intent = '44444444-4444-4444-8444-444444444444';
let db;
function tableStatement(source, table) {
  const pattern = new RegExp(`CREATE TABLE (?:IF NOT EXISTS )?public\\.${table} \\([\\s\\S]*?^\\);`, 'gm');
  const matches = [...source.matchAll(pattern)];
  assert.equal(matches.length, 1, `Expected exactly one reviewed definition for ${table}`);
  const sql = matches[0][0];
  // Fail if the extraction ever includes another statement.
  assert.equal((sql.match(/;/g) || []).length, 1);
  return sql;
}
before(async () => {
  const paymentSql = await readFile(new URL('../../supabase/migrations/20250623211021-0063bba0-7bf6-4223-8c7d-19116d717475.sql', import.meta.url), 'utf8');
  const orderSql = await readFile(new URL('../../supabase/migrations/20250717203407-32f8a9b0-6ad9-4331-898c-03c597e92d6e.sql', import.meta.url), 'utf8');
  db = new PGlite();
  await db.exec('CREATE SCHEMA auth; CREATE TABLE auth.users(id uuid primary key);');
  await db.exec(tableStatement(paymentSql, 'payment_intents'));
  await db.exec(tableStatement(paymentSql, 'funding_transactions'));
  await db.exec(tableStatement(orderSql, 'orders'));
});
after(async () => { await db?.close(); });
beforeEach(async () => {
  await db.exec('TRUNCATE public.funding_transactions, public.payment_intents, public.orders, auth.users CASCADE;');
  await db.query('insert into auth.users(id) values ($1),($2)', [owner,other]);
  await db.query("insert into public.orders(id,user_id,stripe_session_id,amount,currency) values ($1,$2,'pi_fixture',1050,'usd')", [order,owner]);
  await db.query("insert into public.payment_intents(id,user_id,stripe_payment_intent_id,amount) values ($1,$2,'pi_fixture',1050)", [intent,owner]);
});
async function funding(id, user = owner) {
  return db.query("insert into public.funding_transactions(user_id,payment_intent_id,amount_usd,status) values ($1,$2,10.50,'completed') returning id", [user,id]);
}
test('legacy order ID is not a payment-intent FK; prior order update survives failure', async () => {
  // Same two separate SQL operations as the handler, without executing its SDK or HTTP code.
  await db.query("update public.orders set status='paid' where id=$1 and user_id=$2", [order,owner]);
  await assert.rejects(funding(order), error => error.code === '23503');
  assert.equal((await db.query('select status from public.orders where id=$1',[order])).rows[0].status,'paid');
  assert.equal((await db.query('select count(*)::int as n from public.funding_transactions')).rows[0].n,0);
});
test('correcting only the FK still permits duplicate funding on retry', async () => {
  const first = (await funding(intent)).rows[0].id;
  const second = (await funding(intent)).rows[0].id;
  assert.notEqual(first,second);
  assert.equal((await db.query('select count(*)::int as n from public.funding_transactions')).rows[0].n,2);
});
test('legacy FK alone does not bind funding owner to payment-intent owner', async () => {
  await funding(intent,other);
  const rows = (await db.query('select f.user_id as funding_owner,p.user_id as intent_owner from public.funding_transactions f join public.payment_intents p on p.id=f.payment_intent_id')).rows;
  assert.deepEqual(rows,[{funding_owner:other,intent_owner:owner}]);
});
test('legacy nullable FK allows funding without any payment-intent association', async () => {
  await funding(null);
  assert.equal((await db.query('select payment_intent_id from public.funding_transactions')).rows[0].payment_intent_id,null);
});
test('wrapping both writes in a transaction rolls back the order on FK failure', async () => {
  await db.exec('BEGIN');
  try {
    await db.query("update public.orders set status='paid' where id=$1",[order]);
    await assert.rejects(funding(order),error=>error.code==='23503');
  } finally { await db.exec('ROLLBACK'); }
  assert.equal((await db.query('select status from public.orders')).rows[0].status,'pending');
});

test('classifier evaluates actual legacy rows and rejects subsequent funding',async()=>{
  async function snapshot() { return {ownerId:owner,orderId:order,
    orders:(await db.query('select * from public.orders')).rows,
    paymentIntents:(await db.query('select * from public.payment_intents')).rows,
    funding:(await db.query('select * from public.funding_transactions')).rows}; }
  const result=classifyLegacyAssociation(await snapshot());
  assert.deepEqual(result,{kind:'review_candidate',ownerId:owner,orderId:order,paymentIntentId:intent,providerId:'pi_fixture',amountMinor:1050,currency:'usd'});
  await funding(intent,other);
  assert.deepEqual(classifyLegacyAssociation(await snapshot()),{kind:'reconciliation_required',reason:'existing_funding'});
});

test('containment preserves owner reads and denies browser writes despite permissive policies',async()=>{
  const containment=await readFile(new URL('./fixtures/legacy-payment-write-containment.sql',import.meta.url),'utf8');
  await funding(intent);
  await db.exec('BEGIN');
  try {
    await db.exec("create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls; grant usage on schema public to anon,authenticated,service_role;");
    for(const table of ['orders','payment_intents','funding_transactions']) {
      await db.exec('alter table public.'+table+' enable row level security; grant all on public.'+table+' to anon,authenticated,service_role;');
      await db.exec('create policy fixture_owner on public.'+table+" for all to authenticated using (user_id=nullif(current_setting('fixture.user_id',true),'')::uuid) with check (user_id=nullif(current_setting('fixture.user_id',true),'')::uuid);");
      await db.exec('create policy fixture_admin on public.'+table+" for all to authenticated using (current_setting('fixture.admin',true)='yes') with check (current_setting('fixture.admin',true)='yes');");
    }
    await db.exec(containment);
    await db.exec(containment); // Repeat application is safe within the fixture.
    await db.query("select set_config('fixture.user_id',$1,true)",[owner]);
    for(const table of ['orders','payment_intents','funding_transactions']) {
      await db.exec('set local role authenticated');
      assert.equal((await db.query('select count(*)::int as n from public.'+table)).rows[0].n,1);
      await db.exec('reset role');
      assert.equal((await db.query("select has_table_privilege('authenticated',$1,'TRUNCATE') as allowed",['public.'+table])).rows[0].allowed,false);
      // Simulate grants being reintroduced; restrictive policies must still win.
      await db.exec('grant insert,update,delete on public.'+table+' to authenticated,anon');
      await db.query("select set_config('fixture.admin','yes',true)");
      await db.exec('set local role authenticated');
      assert.equal((await db.query("update public."+table+" set status='forged' returning id")).rows.length,0);
      assert.equal((await db.query('delete from public.'+table+' returning id')).rows.length,0);
      await db.exec('reset role');
      await db.exec('set local role anon');
      assert.equal((await db.query('select count(*)::int as n from public.'+table)).rows[0].n,0);
      assert.equal((await db.query("update public."+table+" set status='forged' returning id")).rows.length,0);
      await db.exec('reset role');
    }

    const inserts=[
      "insert into public.orders(user_id,amount) values ($1,1)",
      "insert into public.payment_intents(user_id,stripe_payment_intent_id,amount) values ($1,'pi_forbidden',1)",
      "insert into public.funding_transactions(user_id,amount_usd) values ($1,1)",
    ];
    for(const role of ['anon','authenticated']) {
      await db.exec('set local role '+role);
      for(const statement of inserts) {
        await db.exec('savepoint denied_insert');
        await assert.rejects(db.query(statement,[owner]),error=>error.code==='42501');
        await db.exec('rollback to savepoint denied_insert');
      }
      await db.exec('reset role');
    }
    await db.exec('set local role authenticated; savepoint rejected_insert');
    await assert.rejects(db.query("insert into public.funding_transactions(user_id,payment_intent_id,amount_usd) values ($1,$2,1)",[owner,intent]),error=>error.code==='42501');
    await db.exec('rollback to savepoint rejected_insert; reset role');
    await db.query("select set_config('fixture.admin','no',true)");
    await db.query("select set_config('fixture.user_id',$1,true)",[other]);
    await db.exec('set local role authenticated');
    assert.equal((await db.query('select count(*)::int as n from public.funding_transactions')).rows[0].n,0);

    await db.exec('reset role; create role fixture_inherited nologin; grant fixture_inherited to authenticated; grant insert,update,delete on public.funding_transactions to fixture_inherited; revoke insert,update,delete on public.funding_transactions from authenticated; grant update(status) on public.funding_transactions to authenticated;');
    await db.query("select set_config('fixture.admin','yes',true)");
    await db.exec('set local role authenticated');
    assert.equal((await db.query("update public.funding_transactions set status='forged' returning id")).rows.length,0);
    await db.exec('savepoint rejected_truncate');
    await assert.rejects(db.exec('truncate public.funding_transactions'),error=>error.code==='42501');
    await db.exec('rollback to savepoint rejected_truncate; reset role; savepoint unsafe_inheritance');
    await db.exec('grant truncate on public.funding_transactions to fixture_inherited');
    await assert.rejects(db.exec(containment),/Inherited browser privileges require reconciliation/);

    await db.exec('rollback to savepoint unsafe_inheritance; savepoint unsafe_column_reference');
    await db.exec('grant references(id) on public.funding_transactions to fixture_inherited');
    await assert.rejects(db.exec(containment),/Inherited browser privileges require reconciliation/);
    await db.exec('rollback to savepoint unsafe_column_reference; set local role service_role');
    assert.equal((await db.query("update public.orders set status='backend_fixture' returning id")).rows.length,1);
  } finally { await db.exec('reset role; ROLLBACK'); }
  assert.equal((await db.query('select status from public.orders')).rows[0].status,'pending');
});
