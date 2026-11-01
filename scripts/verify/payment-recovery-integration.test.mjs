import { classifyLegacyAssociation } from '../../supabase/functions/_shared/legacy-payment-association.ts';
import { createConfirmationRepository } from '../../supabase/functions/_shared/payment-confirmation-repository.ts';
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { recoverPaymentAttempt } from '../../supabase/functions/_shared/payment-recovery.ts';
import { createAttemptRepository } from '../../supabase/functions/_shared/payment-attempt-repository.ts';
import { createStripeRecoveryProvider } from '../../supabase/functions/_shared/stripe-recovery-provider.ts';
import { createPaymentRecoveryHandler } from '../../supabase/functions/_shared/payment-recovery-handler.ts';
import { createPaymentIdentityAdapter } from '../../supabase/functions/_shared/payment-identity-adapter.ts';
import { verifyAndRegisterCustomer } from '../../supabase/functions/_shared/customer-provisioning.ts';

let db;
before(async () => {
  db = new PGlite();
  await db.exec(await readFile(new URL('./fixtures/payment-contract.sql', import.meta.url), 'utf8'));
});
after(async () => { await db?.close(); });
beforeEach(async () => { await db.exec('TRUNCATE payment_contract.funding,payment_contract.attempts,payment_contract.customer_mappings'); });
const providerContext = { accountId: 'acct_fixture', livemode: false };
const currentAccount = async () => ({ object: 'account', id: providerContext.accountId });
const request = { ownerId: '11111111-1111-4111-8111-111111111111', requestKey: 'checkout-fixture',
  customerId: 'cus_fixture', amountMinor: 1050, currency: 'usd' };

// Transport shim only: execute actual candidate RPCs under the restricted backend role.
// Tests are sequential: PGlite has one connection; Docker separately tests contention.
async function rpc(name, args) {
  const signatures = {
    reserve_attempt: ['p_owner','p_key','p_customer','p_amount','p_currency'],
    read_attempt: ['p_attempt','p_owner'],
    bind_provider_attempt: ['p_attempt','p_owner','p_provider','p_customer','p_amount','p_currency'],
    resolve_customer: ['p_owner'],
    confirm_provider_payment: ['p_attempt','p_owner','p_provider','p_customer','p_amount','p_received','p_currency','p_status'],
  };
  const keys = signatures[name];
  assert.ok(keys, 'Only reviewed RPCs can execute');
  await db.exec('SET ROLE contract_backend');
  try {
    const placeholders = keys.map((_, index) => `$${index + 1}`).join(',');
    const result = await db.query(`select * from payment_contract.${name}(${placeholders})`, keys.map(key => args[key]));
    const rows = JSON.parse(JSON.stringify(result.rows));
    return { data: ['read_attempt', 'resolve_customer'].includes(name) ? rows : rows[0][name], error: null };
  } catch {
    return { data: null, error: { message: 'Synthetic database failure' } };
  } finally { await db.exec('RESET ROLE'); }
}
function setup({ loseResponse = false, failBind = false, loseBindResponse = false, loseReserveResponse = false, accountId = providerContext.accountId, livemode = false } = {}) {
  const providerPayments = new Map();
  const calls = [];
  let createFailed = false, bindingFailed = false, committedResponseLost = false;
  const client = { currentAccount: async () => ({ object: 'account', id: accountId }), paymentIntents: {
    async create(params, options) {
      calls.push({ params, options });
      const key = options.idempotencyKey;
      let payment = providerPayments.get(key);
      if (!payment) {
        payment = { object: 'payment_intent', livemode, id: `pi_fixture${providerPayments.size + 1}`, amount: params.amount,
          currency: params.currency, customer: params.customer, metadata: { ...params.metadata }, status: 'requires_payment_method' };
        providerPayments.set(key, payment);
      } else assert.deepEqual(params, calls[0].params, 'Retry parameters must remain identical');
      if (loseResponse && !createFailed) { createFailed = true; throw new Error('Lost provider response'); }
      return payment;
    },
    async retrieve(id) {
      const found = [...providerPayments.values()].find(payment => payment.id === id);
      if (!found) throw new Error('Provider payment missing');
      return found;
    },
  } };
  const repository = createAttemptRepository(async (name, args) => {
    if (name === 'bind_provider_attempt' && failBind && !bindingFailed) {
      bindingFailed = true;
      return { data: null, error: { message: 'Synthetic binding failure' } };
    }
    const result = await rpc(name, args);
    if (!committedResponseLost && ((loseBindResponse && name === 'bind_provider_attempt')
      || (loseReserveResponse && name === 'reserve_attempt'))) {
      committedResponseLost = true;
      assert.equal(result.error, null);
      return { data: null, error: { message: 'Committed response lost' } };
    }
    return result;
  });
  return { calls, providerPayments, deps: { ...repository, ...createStripeRecoveryProvider(client, providerContext), now: Date.now } };
}
for (const mismatch of [{ accountId: 'acct_wrong' }, { livemode: true }]) {
  test('provider context mismatch cannot bind or create funding ' + JSON.stringify(mismatch), async () => {
    const { deps, calls } = setup(mismatch);
    await assert.rejects(recoverPaymentAttempt(request, deps));
    assert.equal(calls.length, mismatch.accountId ? 0 : 1);
    const attempts = (await db.query('select state,provider_id from payment_contract.attempts')).rows;
    assert.equal(attempts[0].state, 'reserved'); assert.equal(attempts[0].provider_id, null);
    assert.equal((await db.query('select count(*)::int as n from payment_contract.funding')).rows[0].n, 0);
  });
}
for (const scenario of [{ loseResponse: true }, { failBind: true }]) {
  test(`recovers through actual SQL and both adapters after ${JSON.stringify(scenario)}`, async () => {
    const { deps, calls, providerPayments } = setup(scenario);
    await assert.rejects(recoverPaymentAttempt(request, deps));
    assert.equal((await db.query('select state from payment_contract.attempts')).rows[0].state, 'reserved');
    const recovered = await recoverPaymentAttempt(request, deps);
    assert.equal(recovered.providerId, 'pi_fixture1');
    assert.equal(providerPayments.size, 1);
    assert.equal(calls.length, 2);
    assert.deepEqual(calls[0], calls[1]);
    assert.equal((await db.query('select count(*)::int as n from payment_contract.attempts')).rows[0].n, 1);
    assert.equal((await db.query('select state from payment_contract.attempts')).rows[0].state, 'created');
    await recoverPaymentAttempt(request, deps);
    assert.equal(calls.length, 2, 'Bound recovery must retrieve instead of creating');
    assert.equal((await db.query('select count(*)::int as n from payment_contract.funding')).rows[0].n, 0);
  });
}
test('SQL rejects a changed amount before a second provider creation', async () => {
  const { deps, calls } = setup();
  await recoverPaymentAttempt(request, deps);
  await assert.rejects(recoverPaymentAttempt({ ...request, amountMinor: 999 }, deps));
  assert.equal(calls.length, 1);
});
test('expired unresolved SQL reservation cannot create another provider payment', async () => {
  const { deps, calls } = setup({ loseResponse: true });
  await assert.rejects(recoverPaymentAttempt(request, deps));
  await db.exec("update payment_contract.attempts set created_at=now()-interval '24 hours'");
  await assert.rejects(recoverPaymentAttempt(request, deps), /reconciliation/);
  assert.equal(calls.length, 1);
});
test('lost response after committed binding retrieves the existing provider payment', async () => {
  const { deps, calls, providerPayments } = setup({ loseBindResponse: true });
  await assert.rejects(recoverPaymentAttempt(request, deps));
  assert.equal((await db.query('select state from payment_contract.attempts')).rows[0].state, 'created');
  await recoverPaymentAttempt(request, deps);
  assert.equal(calls.length, 1);
  assert.equal(providerPayments.size, 1);
});
test('lost response after reservation commit reuses the persisted attempt', async () => {
  const { deps, calls } = setup({ loseReserveResponse: true });
  await assert.rejects(recoverPaymentAttempt(request, deps));
  assert.equal(calls.length, 0);
  const id = (await db.query('select id from payment_contract.attempts')).rows[0].id;
  const recovered = await recoverPaymentAttempt(request, deps);
  assert.equal(recovered.attemptId, id);
  assert.equal(calls.length, 1);
  assert.equal((await db.query('select count(*)::int as n from payment_contract.attempts')).rows[0].n, 1);
});
test('HTTP boundary uses trusted identity and recovers through both adapters and SQL', async () => {
  const { deps, calls } = setup({ loseBindResponse: true });
  await db.query("insert into payment_contract.customer_mappings(owner_id,customer_id,provider_account_id,livemode) values ($1,$2,'acct_fixture',false)", [request.ownerId, request.customerId]);
  const identity = createPaymentIdentityAdapter({ auth: { getUser: async token => ({
    data: { user: token === 'fixture-token' ? { id: request.ownerId } : null }, error: null,
  }) } }, rpc, { accountId: 'acct_fixture', livemode: false });
  const handler = createPaymentRecoveryHandler({
    ...identity,
    recovery: deps,
  });
  const send = body => handler(new Request('https://fixture.invalid', { method: 'POST',
    headers: { Authorization: 'Bearer fixture-token', 'Content-Type': 'application/json' }, body: JSON.stringify(body) }));
  const body = { requestKey: request.requestKey, amountMinor: request.amountMinor, currency: request.currency };
  assert.equal((await send({ ...body, ownerId: request.ownerId })).status, 400);
  assert.equal(calls.length, 0);
  assert.equal((await send(body)).status, 409);
  const recovered = await send(body);
  assert.equal(recovered.status, 200);
  assert.equal(recovered.headers.get('cache-control'), 'no-store');
  const result = await recovered.json();
  assert.equal(result.providerId, 'pi_fixture1');
  assert.equal(result.providerStatus, 'requires_payment_method');
  assert.equal(calls.length, 1);
  assert.equal((await db.query('select count(*)::int as n from payment_contract.funding')).rows[0].n, 0);
});
test('unprovisioned verified user cannot create an attempt or provider payment', async () => {
  const { deps, calls } = setup();
  const identity = createPaymentIdentityAdapter({ auth: { getUser: async () => ({
    data: { user: { id: request.ownerId } }, error: null,
  }) } }, rpc, { accountId: 'acct_fixture', livemode: false });
  const handler = createPaymentRecoveryHandler({ ...identity, recovery: deps });
  const result = await handler(new Request('https://fixture.invalid', { method: 'POST',
    headers: { Authorization: 'Bearer fixture', 'Content-Type': 'application/json' },
    body: JSON.stringify({ requestKey: request.requestKey, amountMinor: 1050, currency: 'usd' }) }));
  assert.equal(result.status, 409);
  assert.equal(calls.length, 0);
  assert.equal((await db.query('select count(*)::int as n from payment_contract.attempts')).rows[0].n, 0);
});
test('verified provisioning persists context and resolver refuses another environment', async () => {
  const context = { accountId: 'acct_fixture', livemode: false };
  const register = async input => {
    await db.exec('SET ROLE contract_provisioner');
    try { return (await db.query('select payment_contract.register_customer_mapping($1,$2,$3,$4) as id',
      [input.ownerId, input.customerId, input.accountId, input.livemode])).rows[0].id; }
    finally { await db.exec('RESET ROLE'); }
  };
  const provider = {
    currentAccount: async () => ({ id: context.accountId }),
    retrieveCustomer: async () => ({ id: request.customerId, object: 'customer', livemode: false,
      metadata: { alprax_owner_id: request.ownerId, alprax_provisioning_version: '1' } }), register,
  };
  await verifyAndRegisterCustomer(request.ownerId, request.customerId, context, provider);
  await verifyAndRegisterCustomer(request.ownerId, request.customerId, context, provider);
  const auth = { auth: { getUser: async () => ({ data: { user: { id: request.ownerId } }, error: null }) } };
  assert.equal(await createPaymentIdentityAdapter(auth, rpc, context).resolveCustomer(request.ownerId), request.customerId);
  await assert.rejects(createPaymentIdentityAdapter(auth, rpc, { ...context, livemode: true }).resolveCustomer(request.ownerId), /mapping unavailable/);
  assert.equal((await db.query('select count(*)::int as n from payment_contract.customer_mappings')).rows[0].n, 1);
});

async function confirmationFixture() {
  const { deps } = setup();
  const attempt = await recoverPaymentAttempt(request, deps);
  const row = (await db.query('select * from payment_contract.attempts')).rows[0];
  return { ownerId: request.ownerId, attemptId: row.id, evidence: {
    id: attempt.providerId, ownerId: request.ownerId, attemptId: row.id,
    customerId: request.customerId, amountMinor: 1050, amountReceivedMinor: 1050,
    currency: 'usd', status: 'succeeded',
  } };
}
test('confirmation adapter recovers lost committed response with one pending funding row', async () => {
  const { ownerId, attemptId, evidence } = await confirmationFixture();
  let lost = false;
  const repository = createConfirmationRepository(async (name,args) => {
    const result = await rpc(name,args);
    if (!lost) { lost=true; throw new Error('secret transport details'); }
    return result;
  });
  await assert.rejects(repository.confirm(ownerId,attemptId,evidence), /^Error: Payment confirmation requires reconciliation$/);
  const result = await repository.confirm(ownerId,attemptId,evidence);
  assert.equal(result.state,'pending_settlement');
  assert.deepEqual(await repository.confirm(ownerId,attemptId,evidence),result);
  const rows = (await db.query('select id,state from payment_contract.funding')).rows;
  assert.deepEqual(rows,[{id:result.fundingId,state:'pending_settlement'}]);
});
for (const patch of [{amountReceivedMinor:undefined},{amountReceivedMinor:1049},{amountMinor:NaN},
  {status:'processing'},{currency:'eur'},{ownerId:'22222222-2222-4222-8222-222222222222'},
  {attemptId:'22222222-2222-4222-8222-222222222222'}]) {
  test('confirmation rejects invalid evidence '+JSON.stringify(patch), async () => {
    const {ownerId,attemptId,evidence}=await confirmationFixture();let called=false;
    const repository=createConfirmationRepository(async (...args)=>{called=true;return rpc(...args);});
    await assert.rejects(repository.confirm(ownerId,attemptId,{...evidence,...patch}));
    assert.equal(called,false);
    assert.equal((await db.query('select count(*)::int as n from payment_contract.funding')).rows[0].n,0);
  });
}
for (const patch of [{id:'pi_other'},{customerId:'cus_other'},{amountMinor:1049,amountReceivedMinor:1049}]) {
  test('SQL rejects conflicting confirmation '+JSON.stringify(patch),async()=>{
    const {ownerId,attemptId,evidence}=await confirmationFixture();
    await assert.rejects(createConfirmationRepository(rpc).confirm(ownerId,attemptId,{...evidence,...patch}));
    assert.equal((await db.query('select count(*)::int as n from payment_contract.funding')).rows[0].n,0);
    assert.equal((await db.query('select state from payment_contract.attempts')).rows[0].state,'created');
  });
}
for (const data of [null,{},'not-a-uuid']) {
  test('confirmation sanitizes malformed RPC result '+JSON.stringify(data),async()=>{
    const {ownerId,attemptId,evidence}=await confirmationFixture();
    await assert.rejects(createConfirmationRepository(async()=>({data,error:null})).confirm(ownerId,attemptId,evidence),
      /^Error: Payment confirmation requires reconciliation$/);
  });
}

test('confirmation adapter observes atomic rollback after funding insert',async()=>{
  const {ownerId,attemptId,evidence}=await confirmationFixture();
  await db.exec("create function payment_contract.fail_confirmation_update() returns trigger language plpgsql as $$ begin raise exception 'Synthetic update failure'; end; $$; create trigger fail_confirmation before update on payment_contract.attempts for each row execute function payment_contract.fail_confirmation_update();");
  try {
    await assert.rejects(createConfirmationRepository(rpc).confirm(ownerId,attemptId,evidence),/^Error: Payment confirmation requires reconciliation$/);
    assert.equal((await db.query('select count(*)::int as n from payment_contract.funding')).rows[0].n,0);
    assert.equal((await db.query('select state from payment_contract.attempts')).rows[0].state,'created');
  } finally { await db.exec('drop trigger fail_confirmation on payment_contract.attempts; drop function payment_contract.fail_confirmation_update();'); }
});

function receiptProvider(evidence, patch={}) {
  const raw={livemode:false,object:'payment_intent',id:evidence.id,customer:evidence.customerId,
    amount:evidence.amountMinor,amount_received:evidence.amountReceivedMinor,currency:evidence.currency,
    status:evidence.status,metadata:{alprax_owner_id:evidence.ownerId,alprax_attempt_id:evidence.attemptId},
    client_secret:'synthetic-secret',...patch};
  return createStripeRecoveryProvider({currentAccount,paymentIntents:{
    async retrieve(){return raw;}, async create(){throw new Error('Must not create during confirmation');}
  }}, providerContext);
}
test('retrieved receipt maps through confirmation repository to one pending funding record',async()=>{
  const {ownerId,attemptId,evidence}=await confirmationFixture();
  const provider=receiptProvider(evidence);
  const received=await provider.retrieveConfirmation(evidence.id);
  assert.deepEqual(received,evidence);
  assert.equal('client_secret' in received,false);
  const repository=createConfirmationRepository(rpc);
  const result=await repository.confirm(ownerId,attemptId,received);
  assert.deepEqual(await repository.confirm(ownerId,attemptId,await provider.retrieveConfirmation(evidence.id)),result);
  assert.equal(result.state,'pending_settlement');
  assert.equal((await db.query('select count(*)::int as n from payment_contract.funding')).rows[0].n,1);
});
for(const patch of [{amount_received:undefined},{amount_received:null},{amount_received:'1050'},
  {amount_received:1.5},{amount_received:NaN},{amount_received:Number.MAX_SAFE_INTEGER+1},
  {amount_received:-1},{amount_received:1049},{status:'processing'},{status:'requires_capture'},
  {id:'pi_other'},{metadata:{}},{customer:{id:'cus_fixture',deleted:true}},{object:'charge'}]) {
  test('receipt mapper rejects '+JSON.stringify(patch),async()=>{
    const {evidence}=await confirmationFixture();
    await assert.rejects(receiptProvider(evidence,patch).retrieveConfirmation(evidence.id),
      /^Error: Provider confirmation requires reconciliation$/);
    assert.equal((await db.query('select count(*)::int as n from payment_contract.funding')).rows[0].n,0);
  });
}
test('receipt retrieval sanitizes SDK failure without create fallback',async()=>{
  let calls=0;
  const provider=createStripeRecoveryProvider({currentAccount,paymentIntents:{async retrieve(){calls++;throw new Error('synthetic-secret');},
    async create(){assert.fail('No create fallback');}}}, providerContext);
  await assert.rejects(provider.retrieveConfirmation('invalid'),/^Error: Provider confirmation requires reconciliation$/);
  assert.equal(calls,0);
  await assert.rejects(provider.retrieveConfirmation('pi_fixture'),/^Error: Provider confirmation requires reconciliation$/);
  assert.equal(calls,1);
});

function legacySnapshot() {
  return {ownerId:request.ownerId,orderId:'33333333-3333-4333-8333-333333333333',
    orders:[{id:'33333333-3333-4333-8333-333333333333',user_id:request.ownerId,stripe_session_id:'pi_fixture',amount:1050,currency:'usd'}],
    paymentIntents:[{id:'44444444-4444-4444-8444-444444444444',user_id:request.ownerId,stripe_payment_intent_id:'pi_fixture',amount:1050,currency:'usd',client_secret:'synthetic-secret'}],funding:[]};
}
test('legacy classifier returns only a review candidate without mutating snapshot',()=>{
  const input=legacySnapshot(),before=structuredClone(input);
  assert.deepEqual(classifyLegacyAssociation(input),{kind:'review_candidate',ownerId:input.ownerId,orderId:input.orderId,
    paymentIntentId:input.paymentIntents[0].id,providerId:'pi_fixture',amountMinor:1050,currency:'usd'});
  assert.deepEqual(input,before);
});
for(const [name,mutate] of [
  ['missing order',x=>{x.orders=[];}],['duplicate order',x=>x.orders.push({...x.orders[0]})],
  ['missing intent',x=>{x.paymentIntents=[];}],['duplicate intent',x=>x.paymentIntents.push({...x.paymentIntents[0]})],
  ['wrong owner',x=>{x.paymentIntents[0].user_id='22222222-2222-4222-8222-222222222222';}],
  ['wrong currency',x=>{x.orders[0].currency='eur';}],['wrong amount',x=>{x.paymentIntents[0].amount=1051;}],
  ['string amount',x=>{x.orders[0].amount='1050';}],['fractional amount',x=>{x.orders[0].amount=1.5;}],
  ['unsafe amount',x=>{x.orders[0].amount=Number.MAX_SAFE_INTEGER+1;}],['zero amount',x=>{x.orders[0].amount=0;}],
  ['missing owner',x=>{x.orders[0].user_id=null;}],['malformed snapshot',x=>{x.funding=[null];}],
  ['checkout session',x=>{x.orders[0].stripe_session_id='cs_fixture';x.paymentIntents[0].stripe_payment_intent_id='cs_fixture';}],
]) {
  test('legacy classifier rejects '+name,()=>{const input=legacySnapshot();mutate(input);assert.equal(classifyLegacyAssociation(input).kind,'reconciliation_required');});
}
for(const [name,reference,user] of [
  ['existing intent funding','44444444-4444-4444-8444-444444444444',request.ownerId],
  ['legacy order reference','33333333-3333-4333-8333-333333333333',request.ownerId],
  ['cross-owner reference','44444444-4444-4444-8444-444444444444','22222222-2222-4222-8222-222222222222'],
  ['unassociated owner funding',null,request.ownerId],
]) {
  test('legacy classifier rejects '+name,()=>{const input=legacySnapshot();input.funding.push({id:'55555555-5555-4555-8555-555555555555',user_id:user,payment_intent_id:reference,status:'failed'});
    assert.deepEqual(classifyLegacyAssociation(input),{kind:'reconciliation_required',reason:'existing_funding'});});
}

test('legacy classifier rejects noncanonical UUID funding references',()=>{
  const input=legacySnapshot();input.paymentIntents[0].id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  input.funding.push({id:'55555555-5555-4555-8555-555555555555',user_id:input.ownerId,payment_intent_id:input.paymentIntents[0].id.toUpperCase()});
  assert.deepEqual(classifyLegacyAssociation(input),{kind:'reconciliation_required',reason:'invalid_snapshot'});
});
