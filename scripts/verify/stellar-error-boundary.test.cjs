const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
function load(file, imports, globals = {}) {
  const source = fs.readFileSync(path.resolve(__dirname, '../..', file), 'utf8');
  const exports = {};
  const output = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  vm.runInNewContext(output, { exports, ...globals, require(name) { assert.ok(Object.hasOwn(imports, name), name); return imports[name]; } }, { timeout: 1000 });
  return exports;
}
const helper = load('src/services/stellar/result-code-error.ts', {});
test('durable adapter binds identity and intent and treats ambiguous persistence as recovery only',async()=>{
 const sdk=require('@stellar/stellar-sdk'),source=sdk.Keypair.fromRawEd25519Seed(Buffer.alloc(32,28)).publicKey(),destination=sdk.Keypair.fromRawEd25519Seed(Buffer.alloc(32,29)).publicKey();
 const owner='11111111-1111-4111-8111-111111111111',id='22222222-2222-4222-8222-222222222222',now=1795400000;
 const tx=new sdk.TransactionBuilder(new sdk.Account(source,'12'),{fee:'100',networkPassphrase:sdk.Networks.TESTNET,timebounds:{minTime:0,maxTime:now+300}}).addOperation(sdk.Operation.payment({destination,amount:'1.0000001',asset:sdk.Asset.native()})).build();
 const intentModule=load('src/services/stellar/reservation-intent.ts',{'@stellar/stellar-sdk':sdk});
 const {reserveDurableTestnetPayment}=load('src/services/stellar/durable-reservation.ts',{'./reservation-intent':intentModule});
 for(const mode of ['fresh','repeat','auth-error','wrong-source','write-timeout','write-error','bad-reservation','read-timeout','read-error','wrong-owner','wrong-hash','wrong-amount','unsafe-number','terminal','expired','stale','input-mutation','flag-mutation']){
  const input={envelope:tx.toXDR(),review:{source,destination,amount:'1.0000001',maxFeeStroops:'100'}};
  let calls=0,reserveCalls=0,stale=false;
  const reservation={attempt_id:id,newly_reserved:!['repeat','flag-mutation'].includes(mode)};
  const pending=reserveDurableTestnetPayment(input,{
   authenticate:async()=>{if(mode==='auth-error')throw Error('private auth detail');if(mode==='input-mutation')input.review.destination=source;return{ownerId:owner,source:mode==='wrong-source'?destination:source,assertCurrent(){if(stale)throw Error('Session changed');}};},
   nowSeconds:()=>mode==='expired'&&calls===2?now+300:now,
   rpc:async(name,args)=>{
    calls++;
    if(name==='reserve_attempt'){
     reserveCalls++;
     assert.equal(args.p_owner,owner);assert.equal(args.p_source,source);assert.equal(args.p_destination,destination);assert.equal(args.p_hash,Buffer.from(tx.hash()).toString('hex'));assert.equal(args.p_amount,'10000001');
     if(mode==='write-timeout')throw Error('private write timeout');
     return{error:mode==='write-error'?{message:'private'}:null,data:mode==='bad-reservation'?[{attempt_id:id,newly_reserved:'true'}]:[reservation]};
    }
    assert.equal(name,'read_attempt');assert.equal(args.p_owner,owner);assert.equal(args.p_id,id);
    if(mode==='read-timeout')throw Error('private read timeout');
    if(mode==='stale')stale=true;
    if(mode==='flag-mutation')reservation.newly_reserved=true;
    return{error:mode==='read-error'?{message:'private'}:null,data:[{id,owner_id:mode==='wrong-owner'?'other':owner,source,network:sdk.Networks.TESTNET,
     destination,hash:mode==='wrong-hash'?'ab'.repeat(32):Buffer.from(tx.hash()).toString('hex'),amount_stroops:mode==='wrong-amount'?'2':mode==='unsafe-number'?9007199254740992:'10000001',
     max_fee_stroops:100,source_sequence:'13',max_time:String(now+300),state:mode==='terminal'?'confirmed':'reserved',ledger:mode==='terminal'?42:null}]};
   },
  });
  if(['auth-error','wrong-source'].includes(mode)){await assert.rejects(pending,/^Error: Payment reservation unavailable$/);assert.equal(calls,0);}
  else{const result=await pending;assert.equal(result.kind,['fresh','input-mutation'].includes(mode)?'reserved':'recovery-required',mode);assert.ok(calls<=2);assert.equal(reserveCalls,1);if(result.kind==='reserved')assert.equal(result.intent.destination,destination);}
 }
 for(const malformed of [null,{}, {review:null}, {get envelope(){throw Error('private input detail');}}]){
  let authCalls=0;
  await assert.rejects(reserveDurableTestnetPayment(malformed,{authenticate(){authCalls++;throw Error('Unexpected auth');}}),/^Error: Payment reservation unavailable$/);
  assert.equal(authCalls,0);
 }
});
test('reservation candidate derives exact unsigned testnet intent and rejects unsafe shapes',()=>{
 const sdk=require('@stellar/stellar-sdk'),key=sdk.Keypair.fromRawEd25519Seed(Buffer.alloc(32,26)),source=key.publicKey(),destination=sdk.Keypair.fromRawEd25519Seed(Buffer.alloc(32,27)).publicKey(),now=1795400000;
 const {deriveTestnetReservation}=load('src/services/stellar/reservation-intent.ts',{'@stellar/stellar-sdk':sdk});
 const make=(mode)=>{
  const b=new sdk.TransactionBuilder(new sdk.Account(source,'12'),{fee:mode==='fee'?'101':'100',networkPassphrase:sdk.Networks.TESTNET,timebounds:{minTime:mode==='future-start'?now+1:0,maxTime:mode==='expired'?now:mode==='unbounded'?0:mode==='too-long'?now+301:now+300}});
  if(mode==='other')b.addOperation(sdk.Operation.manageData({name:'x',value:'x'}));
  else b.addOperation(sdk.Operation.payment({destination,amount:'1.0000001',asset:mode==='asset'?new sdk.Asset('USD',destination):sdk.Asset.native(),...(mode==='op-source'?{source}:{})}));
  if(mode==='multiple')b.addOperation(sdk.Operation.payment({destination,amount:'1',asset:sdk.Asset.native()}));
  if(mode==='memo')b.addMemo(sdk.Memo.text('unreviewed'));
  const tx=b.build();if(mode==='signed')tx.sign(key);
  return mode==='fee-bump'?sdk.TransactionBuilder.buildFeeBumpTransaction(source,'100',tx,sdk.Networks.TESTNET):tx;
 };
 const review={source,destination,amount:'1.0000001',maxFeeStroops:'100'},tx=make('valid');
 const result=deriveTestnetReservation(tx.toXDR(),review,now);
 assert.equal(result.hash,Buffer.from(tx.hash()).toString('hex'));assert.equal(result.amountStroops,'10000001');assert.equal(result.sourceSequence,'13');assert.equal(result.maxTime,String(now+300));assert.equal(result.network,sdk.Networks.TESTNET);assert.equal(Object.isFrozen(result),true);
 assert.deepEqual(Object.keys(result).sort(),['network','source','destination','hash','amountStroops','maxFeeStroops','sourceSequence','maxTime'].sort());
 for(const mode of ['fee','future-start','expired','unbounded','too-long','other','asset','op-source','multiple','memo','signed','fee-bump']){
  assert.throws(()=>deriveTestnetReservation(make(mode).toXDR(),review,now),/Invalid testnet reservation intent/,mode);
 }
 for(const changed of [{source:destination},{destination:source},{amount:'1.0000002'},{amount:'1e0'},{maxFeeStroops:'0'},{maxFeeStroops:'4294967296'},{source:'invalid'}])assert.throws(()=>deriveTestnetReservation(tx.toXDR(),{...review,...changed},now),/Invalid testnet reservation intent/);
 for(const envelope of ['invalid','x'.repeat(16385),''])assert.throws(()=>deriveTestnetReservation(envelope,review,now),/Invalid testnet reservation intent/);
 for(const time of [NaN,Infinity,-1,1.5])assert.throws(()=>deriveTestnetReservation(tx.toXDR(),review,time),/Invalid testnet reservation intent/);
 const publicTx=sdk.TransactionBuilder.fromXDR(tx.toXDR(),sdk.Networks.PUBLIC);
 assert.notEqual(result.hash,Buffer.from(publicTx.hash()).toString('hex')); // Network is applied, not discoverable from unsigned XDR.
});
const signer = source => ({ canSign: () => true, publicKey: () => source });
const networkConfig = load('src/lib/stellar/config.ts', {
  '@stellar/stellar-sdk': {
    Horizon: { Server: class { constructor(url) { this.url = url; } } },
    Networks: { TESTNET: 'Test SDF Network ; September 2015', PUBLIC: 'forbidden-public-network' },
  },
});
let telemetryFailure = false;
const { EnhancedStellarTransaction } = load('src/services/stellar/enhanced-transaction.ts', {
  '@stellar/stellar-sdk': {}, '@/utils/error-tracking': { captureError() { if (telemetryFailure) throw Error('Reporting failed'); } }, '@/lib/stellar/config': networkConfig, './result-code-error': helper,
});
test('enhanced sender uses the shared testnet server and passphrase', () => {
  const client = new EnhancedStellarTransaction(async () => () => {});
  assert.equal(client.server, networkConfig.server);
  assert.equal(client.server.url, 'https://horizon-testnet.stellar.org');
  assert.equal(client.networkPassphrase, 'Test SDF Network ; September 2015');
});
test('legacy service configuration forwards the same testnet boundary', () => {
  const service = load('src/services/stellar/config.ts', { '@/lib/stellar/config': networkConfig });
  assert.equal(service.server, networkConfig.server);
  assert.equal(service.network, networkConfig.networkPassphrase);
  assert.equal(service.getBaseFee, networkConfig.getBaseFee);
  assert.equal(service.config.isTestnet, true);
  assert.equal(service.config.horizonUrl, 'https://horizon-testnet.stellar.org');
});
const envelope = codes => ({ response: { data: { extras: { result_codes: codes } } } });
for (const [codes, expected] of [
  [{ transaction: 'tx_bad_seq', operations: ['op_underfunded'] }, 'SEQUENCE_ERROR'],
  [{ operations: ['op_underfunded', 'op_no_destination'] }, 'INSUFFICIENT_BALANCE'],
  [{ operations: ['op_no_destination'] }, 'DESTINATION_NOT_FOUND'],
]) {
  test(`actual submission catch maps ${expected}`, async () => {
    const client = Object.create(EnhancedStellarTransaction.prototype);
    let calls = 0;
    client.server = { async submitTransaction() { calls++; throw envelope(codes); } };
    await assert.rejects(client.submitWithRetry({}, 0), error => error.message === expected);
    assert.equal(calls, 1);
  });
}
const accessor = Object.defineProperty({}, 'response', { get() { throw Error('Must not invoke getter'); } });
for (const error of [null, undefined, 42, 'failure', {}, accessor, envelope({ operations: 'op_underfunded' }), envelope({ operations: { includes() { throw Error('Must not invoke includes'); } } }), new Proxy({}, { getOwnPropertyDescriptor() { throw Error('inspection'); } })]) {
  test('unrecognized or malformed rejection retains identity', async () => {
    const client = Object.create(EnhancedStellarTransaction.prototype);
    client.server = { async submitTransaction() { throw error; } };
    let rejected = false;
    try { await client.submitWithRetry({}, 0); } catch (actual) { rejected = true; assert.equal(actual, error); }
    assert.equal(rejected, true);
  });
}
test('successful submission passes through unchanged', async () => {
  const client = Object.create(EnhancedStellarTransaction.prototype), result = { hash: 'synthetic' }, input = {};
  client.server = { async submitTransaction(value) { assert.equal(value, input); return result; } };
  assert.equal(await client.submitWithRetry(input, 0), result);
});

for (const error of [null, undefined, 42, { message: 42 }, Object.defineProperty({}, 'message', { get() { throw Error('getter invoked'); } }), new Proxy({}, { getOwnPropertyDescriptor() { throw Error('inspection denied'); } })]) {
  test('outer execution returns failure for malformed rejection without retry', async () => {
    const client = Object.create(EnhancedStellarTransaction.prototype);
    let calls = 0;
    client.maxRetries = 3; client.checkpoint = async () => () => {};
    client.server = { async loadAccount() { calls++; throw error; } };
    const result = await client.executeTransaction(signer('synthetic'), { source: 'synthetic', destination: 'synthetic', maxFeeStroops: '100', amount: '1' });
    assert.equal(result.success, false);
    assert.equal(result.error, 'An unknown error occurred');
    assert.equal(result.retryCount, 1);
    assert.equal(calls, 1);
  });
}

test('telemetry failure cannot replace the transaction failure result', async () => {
  const client = Object.create(EnhancedStellarTransaction.prototype);
  client.maxRetries = 3; client.checkpoint = async () => () => {};
  client.server = { async loadAccount() { throw Error('支付失败'); } };
  telemetryFailure = true;
  try {
    const result = await client.executeTransaction(signer('synthetic'), { source: 'synthetic', destination: 'synthetic', maxFeeStroops: '100', amount: '1' });
    assert.equal(result.success, false);
    assert.equal(result.error, '支付失败');
    assert.equal(result.retryCount, 1);
  } finally { telemetryFailure = false; }
});

for (const rejection of [Error('timeout'), Error('ECONNRESET'), null, envelope({ transaction: 'tx_bad_seq' })]) {
  test('submission failure preserves hash and never rebuilds or resubmits', async () => {
    let builds = 0, submissions = 0, loads = 0, signs = 0;
    const signed = { sign() { signs++; }, toXDR() { return 'fixture-unsigned-xdr'; }, hash() { return Buffer.from('ab'.repeat(32), 'hex'); } };
    const sdk = {
      TransactionBuilder: class {
        addOperation() { return this; }
        build() { builds++; return signed; }
      },
      Operation: { payment: value => value }, Asset: { native: () => 'native' },
    };
    const { EnhancedStellarTransaction: Client } = load('src/services/stellar/enhanced-transaction.ts', {
      '@stellar/stellar-sdk': sdk, '@/utils/error-tracking': { captureError() {} },
      '@/lib/stellar/config': networkConfig, './result-code-error': helper,
    });
    const client = new Client(async () => () => {});
    client.server = {
      async loadAccount() { loads++; return {}; }, async fetchBaseFee() { return 100; },
      async submitTransaction() { submissions++; throw rejection; },
    };
    const result = await client.executeTransaction(signer('source'), { source: 'source', destination: 'destination', maxFeeStroops: '100', amount: '1', maxRetries: 3 });
    assert.equal(result.success, false);
    assert.equal(result.reconciliationRequired, true);
    assert.equal(result.hash, 'ab'.repeat(32));
    assert.equal(loads, 1); assert.equal(builds, 1); assert.equal(signs, 1); assert.equal(submissions, 1);
  });
}

test('installed SDK public-only and wrong-source keys are rejected before network access', async () => {
  const { Keypair } = require('@stellar/stellar-sdk');
  const a = Keypair.fromRawEd25519Seed(Buffer.alloc(32, 1));
  const b = Keypair.fromRawEd25519Seed(Buffer.alloc(32, 2));
  for (const key of [Keypair.fromPublicKey(a.publicKey()), b, null, {}]) {
    const client = new EnhancedStellarTransaction(async () => () => {});
    let requests = 0;
    client.server = { async loadAccount() { requests++; throw Error('Network forbidden'); } };
    const result = await client.executeTransaction(key, { source: a.publicKey(), destination: b.publicKey(), maxFeeStroops: '100', amount: '1' });
    assert.equal(result.success, false);
    assert.equal(result.retryCount, 0);
    assert.equal(requests, 0);
  }
});

test('caller mutation cannot replace source or payment details after account load starts', async () => {
  const { Asset, Keypair } = require('@stellar/stellar-sdk');
  const asset = new Asset('USD', Keypair.fromRawEd25519Seed(Buffer.alloc(32, 3)).publicKey());
  let release;
  const waiting = new Promise(resolve => { release = resolve; });
  let payment;
  const sdk = {
    TransactionBuilder: class {
      addOperation(value) { payment = value; return this; }
      build() { return { sign() {}, toXDR() { return 'fixture-unsigned-xdr'; }, hash() { return Buffer.from('cd'.repeat(32), 'hex'); } }; }
    },
    Operation: { payment: value => value }, Asset,
  };
  const { EnhancedStellarTransaction: Client } = load('src/services/stellar/enhanced-transaction.ts', {
    '@stellar/stellar-sdk': sdk, '@/utils/error-tracking': { captureError() {} }, '@/lib/stellar/config': networkConfig, './result-code-error': helper,
  });
  const client = new Client(async () => () => {});
  client.server = { async loadAccount(source) { assert.equal(source, 'source'); await waiting; return {}; }, async fetchBaseFee() { return 100; }, async submitTransaction() { return { hash: 'cd'.repeat(32), ledger: 42, successful: true }; } };
  const options = { source: 'source', destination: 'original', maxFeeStroops: '100', amount: '1', asset };
  const pending = client.executeTransaction(signer('source'), options);
  options.source = 'other'; options.destination = 'attacker'; options.amount = '999';
  asset.code = 'OTHER';
  release();
  assert.equal((await pending).success, true);
  assert.equal(payment.destination, 'original'); assert.equal(payment.amount, '1');
  assert.equal(payment.asset.getCode(), 'USD'); assert.notEqual(payment.asset, asset);
});

for (const successful of [true, false]) {
  test(`reconciliation checks hash and ledger for successful=${successful}`, async () => {
    const client = new EnhancedStellarTransaction(async () => () => {}), hash = 'ab'.repeat(32);
    client.server = { transactions() { return { transaction(value) { assert.equal(value, hash); return { async call() { return { hash, ledger_attr: 12, successful }; } }; } }; } };
    const result = await client.reconcileTransaction(hash);
    assert.equal(result.status, successful ? 'confirmed' : 'failed');
    assert.equal(result.hash, hash); assert.equal(result.ledger, 12);
  });
}
for (const response of [null, {}, { hash: 'cd'.repeat(32), ledger_attr: 12, successful: true }, { hash: 'ab'.repeat(32), ledger_attr: 0, successful: true }, { hash: 'ab'.repeat(32), ledger_attr: 12, successful: 'true' }, { hash: 'ab'.repeat(32), ledger: 12, successful: true }]) {
  test('malformed or mismatched reconciliation evidence stays unresolved', async () => {
    const client = new EnhancedStellarTransaction(async () => () => {});
    client.server = { transactions: () => ({ transaction: () => ({ call: async () => response }) }) };
    assert.equal((await client.reconcileTransaction('ab'.repeat(32))).status, 'unresolved');
  });
}
for (const error of [{ response: { status: 404 } }, Error('timeout')]) {
  test('missing record or network failure never authorizes a resend', async () => {
    const client = new EnhancedStellarTransaction(async () => () => {});
    client.server = { transactions: () => ({ transaction: () => ({ call: async () => { throw error; } }) }) };
    assert.equal((await client.reconcileTransaction('ab'.repeat(32))).status, 'unresolved');
  });
}
test('invalid reconciliation hash is rejected without requesting Horizon', async () => {
  const client = new EnhancedStellarTransaction(async () => () => {});
  let calls = 0; client.server = { transactions() { calls++; throw Error('Forbidden'); } };
  await assert.rejects(client.reconcileTransaction('../accounts'), /Invalid transaction hash/);
  assert.equal(calls, 0);
});

test('installed Horizon SDK transforms raw ledger responses through an offline transport', async () => {
  const { Horizon } = require('@stellar/stellar-sdk');
  const originalFetch = globalThis.fetch;
  const hash = 'ab'.repeat(32);
  let requests = 0;
  try {
    for (const successful of [true, false]) {
      // The SDK's default transport is fetch; no request may leave this process.
      globalThis.fetch = async (input, init) => {
        requests++;
        const request = new Request(input, init);
        assert.equal(request.method, 'GET');
        const url = new URL(request.url);
        assert.equal(url.origin, 'https://horizon-testnet.stellar.org');
        assert.equal(url.pathname, `/transactions/${hash}`);
        return Response.json({
          hash, ledger: 42, successful,
          _links: { ledger: { href: 'https://horizon-testnet.stellar.org/ledgers/42' } },
        });
      };
      const client = new EnhancedStellarTransaction(async () => () => {});
      client.server = new Horizon.Server('https://horizon-testnet.stellar.org');
      const result = await client.reconcileTransaction(hash);
      assert.equal(result.status, successful ? 'confirmed' : 'failed');
      assert.equal(result.ledger, 42);
    }
    assert.equal(requests, 2);
  } finally { globalThis.fetch = originalFetch; }
});

test('installed Horizon SDK rejection keeps the result codes the app classifies', async () => {
  const sdk = require('@stellar/stellar-sdk');
  const key = sdk.Keypair.fromRawEd25519Seed(Buffer.alloc(32, 14));
  const tx = new sdk.TransactionBuilder(new sdk.Account(key.publicKey(), '1'), { fee: '100', networkPassphrase: sdk.Networks.TESTNET })
    .addOperation(sdk.Operation.payment({ destination: sdk.Keypair.fromRawEd25519Seed(Buffer.alloc(32, 15)).publicKey(), asset: sdk.Asset.native(), amount: '1' }))
    .setTimeout(300).build();
  tx.sign(key);
  const originalFetch = globalThis.fetch;
  try {
    for (const [result_codes, expected] of [
      [{ transaction: 'tx_bad_seq' }, 'SEQUENCE_ERROR'],
      [{ transaction: 'tx_failed', operations: ['op_underfunded'] }, 'INSUFFICIENT_BALANCE'],
      [{ transaction: 'tx_failed', operations: ['op_no_destination'] }, 'DESTINATION_NOT_FOUND'],
    ]) {
      globalThis.fetch = async (input, init) => {
        assert.equal(new Request(input, init).method, 'POST');
        return Response.json({ status: 400, extras: { result_codes } }, { status: 400 });
      };
      const server = new sdk.Horizon.Server('https://horizon-testnet.stellar.org');
      await assert.rejects(server.submitTransaction(tx, { skipMemoRequiredCheck: true }),
        error => helper.resultCodeError(error) === expected);
    }
  } finally { globalThis.fetch = originalFetch; }
});

for (const response of [null, {},
  { hash: 'ef'.repeat(32), ledger: 42, successful: true },
  { hash: 'ab'.repeat(32), ledger: 0, successful: true },
  { hash: 'ab'.repeat(32), ledger: 1.5, successful: true },
  { hash: 'ab'.repeat(32), ledger: 42, successful: false },
  { hash: 'ab'.repeat(32), ledger: 42, successful: 'true' },
  { hash: 'ab'.repeat(32), ledger: 42, successful: true },
]) {
  test('submission success requires matching hash, positive ledger and explicit success', async () => {
    let submissions = 0, builds = 0;
    const sdk = {
      TransactionBuilder: class {
        addOperation() { return this; }
        build() { builds++; return { sign() {}, toXDR() { return 'fixture-unsigned-xdr'; }, hash() { return Buffer.from('ab'.repeat(32), 'hex'); } }; }
      },
      Operation: { payment: value => value }, Asset: { native: () => 'native' },
    };
    const { EnhancedStellarTransaction: Client } = load('src/services/stellar/enhanced-transaction.ts', {
      '@stellar/stellar-sdk': sdk, '@/utils/error-tracking': { captureError() {} },
      '@/lib/stellar/config': networkConfig, './result-code-error': helper,
    });
    const client = new Client(async () => () => {});
    client.server = { loadAccount: async () => ({}), fetchBaseFee: async () => 100,
      submitTransaction: async () => { submissions++; return response; } };
    const result = await client.executeTransaction(signer('source'), { source: 'source', destination: 'destination', maxFeeStroops: '100', amount: '1' });
    const expected = response?.hash === 'ab'.repeat(32) && response?.ledger === 42 && response?.successful === true;
    assert.equal(result.success, expected);
    assert.equal(result.hash, 'ab'.repeat(32));
    assert.equal(result.reconciliationRequired, expected ? undefined : true);
    assert.equal(builds, 1); assert.equal(submissions, 1);
  });
}

test('invalid payment amounts and unbounded retries fail before network access', async () => {
  const amounts = [undefined, null, 1, '', '0', '0.0000000', '-1', 'NaN', 'Infinity', '1e2', ' 1', '1 ', '1abc', '01', '.1', '1.', '0.00000001', '922337203685.4775808', '9'.repeat(200)];
  for (const options of [...amounts.map(amount => ({ amount, maxFeeStroops: '100' })), ...[Infinity, NaN, -1, 4, 1.5, '3'].map(maxRetries => ({ maxFeeStroops: '100', amount: '1', maxRetries }))]) {
    const client = new EnhancedStellarTransaction(async () => () => {});
    let requests = 0;
    client.server = { async loadAccount() { requests++; throw Error('Network forbidden'); } };
    const result = await client.executeTransaction(signer('source'), { source: 'source', destination: 'destination', ...options });
    assert.equal(result.success, false); assert.equal(result.retryCount, 0); assert.equal(requests, 0);
  }
});
test('exact minimum and maximum amounts and bounded retries reach preparation unchanged', async () => {
  for (const amount of ['0.0000001', '1', '1.0000000', '922337203685.4775807']) {
    for (const maxRetries of [0, 3]) {
      const client = new EnhancedStellarTransaction(async () => () => {});
      let requests = 0;
      client.server = { async loadAccount() { requests++; throw Error('Stop at offline preparation'); } };
      const result = await client.executeTransaction(signer('source'), { source: 'source', destination: 'destination', amount, maxFeeStroops: '100', maxRetries });
      assert.equal(requests, 1); assert.equal(result.error, 'Stop at offline preparation');
    }
  }
});

test('missing recovery checkpoint denies execution before network access', async () => {
 const client=new EnhancedStellarTransaction();let calls=0;
 client.server={loadAccount:async()=>{calls++;throw Error('Forbidden');}};
 const result=await client.executeTransaction(signer('source'),{source:'source',destination:'destination',maxFeeStroops: '100', amount:'1'});
 assert.equal(result.success,false);assert.equal(result.error,'Payment recovery is unavailable');assert.equal(calls,0);
});
test('checkpoint must finish before signing or submission and failure keeps recovery hold',async()=>{
 let signed=0,submitted=0,release;
 const wait=new Promise(resolve=>{release=resolve});
 const sdk={TransactionBuilder:class{addOperation(){return this;}build(){return{toXDR:()=> 'fixture-unsigned-xdr',hash:()=>Buffer.from('ab'.repeat(32),'hex'),sign(){signed++;}};}},Operation:{payment:v=>v},Asset:{native:()=> 'native'}};
 const {EnhancedStellarTransaction:Client}=load('src/services/stellar/enhanced-transaction.ts',{'@stellar/stellar-sdk':sdk,'@/utils/error-tracking':{captureError(){}},'@/lib/stellar/config':networkConfig,'./result-code-error':helper});
 const client=new Client(async record=>{assert.equal(record.hash,'ab'.repeat(32));await wait;throw Error('Storage unavailable');});
 client.server={loadAccount:async()=>({}),fetchBaseFee:async()=>100,submitTransaction:async()=>{submitted++;}};
 const pending=client.executeTransaction(signer('source'),{source:'source',destination:'destination',maxFeeStroops: '100', amount:'1'});
 await new Promise(resolve=>setImmediate(resolve));assert.equal(signed,0);assert.equal(submitted,0);release();
 const result=await pending;assert.equal(result.reconciliationRequired,true);assert.equal(result.hash,undefined);assert.equal(signed,0);assert.equal(submitted,0);
});
const {createStellarAttemptJournal}=load('src/services/stellar/attempt-journal.ts',{});
test('saved payment confirmation verifies installed-SDK envelope against exact native intent',async()=>{
 const sdk=require('@stellar/stellar-sdk'),source=sdk.Keypair.fromRawEd25519Seed(Buffer.alloc(32,22)).publicKey(),destination=sdk.Keypair.fromRawEd25519Seed(Buffer.alloc(32,23)).publicKey();
 const build=(mode)=>{
  const builder=new sdk.TransactionBuilder(new sdk.Account(source,'12'),{fee:'100',networkPassphrase:sdk.Networks.TESTNET}).setTimeout(300);
  if(mode==='other-operation')builder.addOperation(sdk.Operation.manageData({name:'test',value:'test'}));
  else builder.addOperation(sdk.Operation.payment({destination,amount:'1.0000001',asset:mode==='asset'?new sdk.Asset('USD',destination):sdk.Asset.native(),...(mode==='op-source'?{source:destination}:{})}));
  if(mode==='multiple')builder.addOperation(sdk.Operation.payment({destination,amount:'1',asset:sdk.Asset.native()}));
  const tx=builder.build();return mode==='fee-bump'?sdk.TransactionBuilder.buildFeeBumpTransaction(source,'100',tx,sdk.Networks.TESTNET):tx;
 };
 for(const mode of ['confirmed','failed','missing','malformed','wrong-envelope','source','destination','amount','network','hash','asset','multiple','other-operation','op-source','fee-bump','invalid-amount','mutated']){
  const tx=build(mode),hash=Buffer.from(tx.hash()).toString('hex');
  const expected={hash,source,destination,amount:'1.0000001',network:sdk.Networks.TESTNET};
  if(mode==='source')expected.source=destination;
  if(mode==='destination')expected.destination=source;
  if(mode==='amount')expected.amount='1.0000002';
  if(mode==='invalid-amount')expected.amount='1e0';
  if(mode==='network')expected.network=sdk.Networks.PUBLIC;
  if(mode==='hash')expected.hash='ab'.repeat(32);
  let reads=0;
  const server={transactions:()=>({transaction(requested){assert.equal(requested,hash);return{call:async()=>{
   reads++;if(mode==='mutated')expected.destination=source;
   return{hash,ledger_attr:42,successful:mode!=='failed',envelope_xdr:mode==='missing'?undefined:mode==='malformed'?'invalid':mode==='wrong-envelope'?build('multiple').toXDR():tx.toXDR()};
  }};}})};
  const {EnhancedStellarTransaction:Client}=load('src/services/stellar/enhanced-transaction.ts',{'@stellar/stellar-sdk':sdk,'@/utils/error-tracking':{captureError(){}},'@/lib/stellar/config':{server,networkPassphrase:sdk.Networks.TESTNET},'./result-code-error':helper});
  const result=await new Client().reconcileTransaction(hash,expected);
  assert.equal(result.status,mode==='confirmed'||mode==='mutated'?'confirmed':mode==='failed'?'failed':'unresolved',mode);
  assert.equal(reads,1);
 }
});
test('recovery reads reject concurrent changes across the final owner check',async()=>{
 const source='G'+'A'.repeat(55);
 const saved=JSON.stringify({version:1,ownerId:'owner',hash:'ab'.repeat(32),source,destination:'G'+'B'.repeat(55),amount:'1',network:'Test SDF Network ; September 2015'});
 for(const mode of ['unchanged','empty','removed','replaced','appeared','unreadable','owner']) {
  let raw=mode==='empty'||mode==='appeared'?null:saved,checks=0,changed=false,writes=0;
  let release;const gate=new Promise(resolve=>{release=resolve;});
  let entered;const checking=new Promise(resolve=>{entered=resolve;});
  const journal=createStellarAttemptJournal('owner',source,{
   storage:{getItem(){if(changed&&mode==='unreadable')throw Error('Storage denied');return raw;},setItem(){writes++;}},
   locks:{request(){throw Error('Read must not acquire a write lock');}},
   assertOwner:async()=>{if(++checks===2){entered();await gate;}},
   assertCurrentOwner(){if(changed&&mode==='owner')throw Error('Owner changed');},
  });
  const pending=journal.read();
  await checking;assert.equal(checks,2);
  changed=true;
  if(mode==='removed')raw=null;
  if(mode==='replaced')raw=JSON.stringify({...JSON.parse(saved),hash:'cd'.repeat(32)});
  if(mode==='appeared')raw=saved;
  release();
  if(mode==='unchanged')assert.equal((await pending).hash,'ab'.repeat(32));
  else if(mode==='empty')assert.equal(await pending,null);
  else await assert.rejects(pending,/recovery changed|Storage denied|Owner changed/);
  assert.equal(writes,0);
 }
});
test('reserved attempt guard rejects removed, replaced or unreadable persistence',async()=>{
 const source='G'+'A'.repeat(55),record={hash:'ab'.repeat(32),source,destination:'G'+'B'.repeat(55),amount:'1',network:'Test SDF Network ; September 2015'};
 for(const mode of ['removed','replaced','unreadable','owner']) {
  let raw=null,changed=false,ownerChecks=0;
  const journal=createStellarAttemptJournal('owner',source,{
   storage:{getItem(){if(changed&&mode==='unreadable')throw Error('Storage denied');return raw;},setItem(k,v){raw=v;}},
   locks:{request:async(k,o,fn)=>fn()},assertOwner:async()=>{},
   assertCurrentOwner(){ownerChecks++;if(changed&&mode==='owner')throw Error('Owner changed');},
  });
  const guard=await journal.reserve(record);guard();assert.equal(ownerChecks,1);
  changed=true;
  if(mode==='removed')raw=null;
  if(mode==='replaced')raw=JSON.stringify({...JSON.parse(raw),hash:'cd'.repeat(32)});
  assert.throws(guard,/persistence unavailable|Storage denied|Owner changed/);
  assert.equal(ownerChecks,2);
 }
});
test('reservation loss at signing boundaries prevents submission without retry',async()=>{
 for(const phase of ['before-sign','after-sign']) {
  const source='G'+'A'.repeat(55),destination='G'+'B'.repeat(55);
  let raw=null,signs=0,submits=0,loads=0;
  const journal=createStellarAttemptJournal('owner',source,{
   storage:{getItem:()=>raw,setItem(k,v){raw=v;}},locks:{request:async(k,o,fn)=>fn()},
   assertOwner:async()=>{},assertCurrentOwner:()=>{},
  });
  const sdk={TransactionBuilder:class{addOperation(){return this;}build(){return{toXDR:()=> 'fixture-unsigned-xdr',hash:()=>Buffer.from('ab'.repeat(32),'hex'),sign(){signs++;if(phase==='after-sign')raw=null;}};}},Operation:{payment:v=>v},Asset:{native:()=> 'native'}};
  const {EnhancedStellarTransaction:Client}=load('src/services/stellar/enhanced-transaction.ts',{'@stellar/stellar-sdk':sdk,'@/utils/error-tracking':{captureError(){}},'@/lib/stellar/config':networkConfig,'./result-code-error':helper});
  const client=new Client(async attempt=>{const guard=await journal.reserve(attempt);if(phase==='before-sign')raw=null;return guard;});
  client.server={loadAccount:async()=>{loads++;return{};},fetchBaseFee:async()=>100,submitTransaction:async()=>{submits++;}};
  const result=await client.executeTransaction(signer(source),{source,destination,amount:'1',maxFeeStroops:'100'});
  assert.equal(result.success,false);assert.equal(result.reconciliationRequired,true);
  assert.equal(result.hash,'ab'.repeat(32));assert.equal(submits,0);assert.equal(loads,1);
  assert.equal(signs,phase==='after-sign'?1:0);
 }
});
test('journal persists public identity across instances and excludes competing callers',async()=>{
 const store=new Map();let tail=Promise.resolve();
 const storage={getItem:key=>store.get(key)??null,setItem:(key,value)=>store.set(key,value)};
 const locks={request(key,options,fn){const next=tail.then(fn);tail=next.catch(()=>{});return next;}};
 const deps={storage,locks,assertCurrentOwner:()=>{},assertOwner:async()=>{}};
 const source='G'+'A'.repeat(55),record={hash:'ab'.repeat(32),source,destination:'G'+'B'.repeat(55),maxFeeStroops: '100', amount:'1',network:'Test SDF Network ; September 2015',secret:'must not persist'};
 const a=createStellarAttemptJournal('owner',source,deps),b=createStellarAttemptJournal('owner',source,deps);
 const results=await Promise.allSettled([a.reserve(record),b.reserve(record)]);
 assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
 assert.equal((await b.read()).hash,record.hash);assert.equal([...store.values()][0].includes('must not persist'),false);
 await assert.rejects(b.reserve(record),/reconciliation/);
});
test('journal fails closed for storage corruption, unavailable locks and changed owner',async()=>{
 const source='G'+'A'.repeat(55),record={hash:'ab'.repeat(32),source,destination:'G'+'B'.repeat(55),maxFeeStroops: '100', amount:'1',network:'Test SDF Network ; September 2015'};
 const locks={request:async(k,o,fn)=>fn()};
 await assert.rejects(createStellarAttemptJournal('owner',source,{locks,storage:{getItem:()=>'{bad',setItem(){}},assertCurrentOwner:()=>{},assertOwner:async()=>{}}).read());
 await assert.rejects(createStellarAttemptJournal('owner',source,{locks:undefined,storage:{getItem:()=>null,setItem(){}},assertCurrentOwner:()=>{},assertOwner:async()=>{}}).reserve(record),/coordination/);
 let writes=0;
 await assert.rejects(createStellarAttemptJournal('owner',source,{locks,storage:{getItem:()=>null,setItem(){writes++;}},assertCurrentOwner:()=>{},assertOwner:async()=>{throw Error('Owner changed');}}).reserve(record),/Owner changed/);assert.equal(writes,0);
 await assert.rejects(createStellarAttemptJournal('owner',source,{locks,storage:{getItem:()=>null,setItem(){throw Error('Quota');}},assertCurrentOwner:()=>{},assertOwner:async()=>{}}).reserve(record),/Quota/);
});

test('owner invalidation at checkpoint handoff prevents signing and submission',async()=>{
 let signed=0,submitted=0;
 const sdk={TransactionBuilder:class{addOperation(){return this;}build(){return{toXDR:()=> 'fixture-unsigned-xdr',hash:()=>Buffer.from('ab'.repeat(32),'hex'),sign(){signed++;}};}},Operation:{payment:v=>v},Asset:{native:()=> 'native'}};
 const {EnhancedStellarTransaction:Client}=load('src/services/stellar/enhanced-transaction.ts',{'@stellar/stellar-sdk':sdk,'@/utils/error-tracking':{captureError(){}},'@/lib/stellar/config':networkConfig,'./result-code-error':helper});
 const client=new Client(async()=>()=>{throw Error('Owner changed');});
 client.server={loadAccount:async()=>({}),fetchBaseFee:async()=>100,submitTransaction:async()=>{submitted++;}};
 const result=await client.executeTransaction(signer('source'),{source:'source',destination:'destination',maxFeeStroops: '100', amount:'1'});
 assert.equal(result.reconciliationRequired,true);assert.equal(result.hash,'ab'.repeat(32));assert.equal(signed,0);assert.equal(submitted,0);
});

test('existing attempt A prevents candidate B without returning B as recovery identity',async()=>{
 const source='G'+'A'.repeat(55),destination='G'+'B'.repeat(55);let stored=null,signs=0,submits=0;
 const journal=createStellarAttemptJournal('owner',source,{storage:{getItem:()=>stored,setItem:(k,v)=>{stored=v;}},locks:{request:async(k,o,fn)=>fn()},assertOwner:async()=>{},assertCurrentOwner:()=>{}});
 await journal.reserve({hash:'aa'.repeat(32),source,destination,maxFeeStroops: '100', amount:'1',network:'Test SDF Network ; September 2015'});
 const sdk={TransactionBuilder:class{addOperation(){return this;}build(){return{toXDR:()=> 'fixture-unsigned-xdr',hash:()=>Buffer.from('bb'.repeat(32),'hex'),sign(){signs++;}};}},Operation:{payment:v=>v},Asset:{native:()=> 'native'}};
 const {EnhancedStellarTransaction:Client}=load('src/services/stellar/enhanced-transaction.ts',{'@stellar/stellar-sdk':sdk,'@/utils/error-tracking':{captureError(){}},'@/lib/stellar/config':networkConfig,'./result-code-error':helper});
 const client=new Client(journal.reserve);client.server={loadAccount:async()=>({}),fetchBaseFee:async()=>100,submitTransaction:async()=>{submits++;}};
 const result=await client.executeTransaction(signer(source),{source,destination,maxFeeStroops: '100', amount:'1'});
 assert.equal(result.reconciliationRequired,true);assert.equal(result.hash,undefined);assert.equal((await journal.read()).hash,'aa'.repeat(32));assert.equal(signs,0);assert.equal(submits,0);
});

const {captureWalletSession}=load('src/services/stellar/wallet-session.ts',{});
test('wallet session verifies identity and invalidates synchronously on logout/refresh/close',async()=>{
 for(const mode of ['logout','refresh','close']){
  let event,closed=0,verifiedToken;
  const session={user:{id:'owner'},access_token:'synthetic-token',refresh_token:'synthetic-refresh',expires_at:Math.floor(Date.now()/1000)+300};
  const auth={onAuthStateChange:cb=>{event=cb;return{data:{subscription:{unsubscribe(){closed++;}}}};},getSession:async()=>({data:{session},error:null}),getUser:async token=>{verifiedToken=token;return{data:{user:{id:'owner'}},error:null};}};
  const scope=await captureWalletSession(auth,'owner');assert.equal(verifiedToken,'synthetic-token');scope.assertCurrentOwner();await scope.assertOwner();
  if(mode==='close')scope.close();else event(mode==='logout'?'SIGNED_OUT':'TOKEN_REFRESHED',mode==='logout'?null:{...session,access_token:'new-token'});
  assert.throws(scope.assertCurrentOwner,/changed/);await assert.rejects(scope.assertOwner(),/changed/);
  if(mode!=='close')scope.close();assert.equal(closed,1);
 }
});
test('wallet session rejects identity mismatch, expiry and logout during verification',async()=>{
 for(const mode of ['identity','expiry','race']){
  let event,closed=0;
  const session={user:{id:'owner'},access_token:'synthetic-token',refresh_token:'synthetic-refresh',expires_at:mode==='expiry'?1:Math.floor(Date.now()/1000)+300};
  const auth={onAuthStateChange:cb=>{event=cb;return{data:{subscription:{unsubscribe(){closed++;}}}};},getSession:async()=>({data:{session},error:null}),getUser:async()=>{if(mode==='race')event('SIGNED_OUT',null);return{data:{user:{id:mode==='identity'?'other':'owner'}},error:null};}};
  await assert.rejects(captureWalletSession(auth,'owner'),/verification failed/);assert.equal(closed,1);
 }
});

test('authenticated wallet composition binds owner/source and recovers before decryption',async()=>{
 const sdk=require('@stellar/stellar-sdk');const key=sdk.Keypair.fromRawEd25519Seed(Buffer.alloc(32,7));const destination=sdk.Keypair.fromRawEd25519Seed(Buffer.alloc(32,8)).publicKey();
 for(const mode of ['send','existing','wrong-owner','wrong-key','switch']){
  let decrypted=0,sent=0,closed=0;const store=new Map(),filters=[];
  const scope={assertOwner:async()=>{},assertCurrentOwner(){if(mode==='switch'&&decrypted)throw Error('Account changed');},close(){closed++;}};
  const {sendAuthenticatedTestnetPayment}=load('src/services/stellar/authenticated-wallet.ts',{
   '@stellar/stellar-sdk':sdk,'@/integrations/supabase/client':{supabase:{}},'@/lib/security/encryption':{decryptStellarSecret(){}},
   './wallet-session':{captureWalletSession:async(auth,owner)=>{assert.equal(owner,'owner');return scope;}},
   './attempt-journal':{createStellarAttemptJournal},
   './enhanced-transaction':{EnhancedStellarTransaction:class{constructor(checkpoint){this.checkpoint=checkpoint;}async reconcileTransaction(hash,attempt){assert.equal(attempt.hash,hash);assert.equal(attempt.source,key.publicKey());assert.equal(attempt.destination,destination);assert.equal(attempt.amount,'1');return{hash,status:'unresolved'};}async executeTransaction(signer,options){assert.equal(signer.publicKey(),key.publicKey());const check=await this.checkpoint({hash:'ab'.repeat(32),source:options.source,destination:options.destination,maxFeeStroops: '100', amount:options.amount,network:'Test SDF Network ; September 2015'});check();sent++;return{success:true,hash:'ab'.repeat(32)};}}},
  });
  const builder={select(){return this;},eq(k,v){filters.push([k,v]);return this;},async single(){return{error:null,data:{user_id:mode==='wrong-owner'?'other':'owner',public_key:key.publicKey(),encrypted_secret:'synthetic-ciphertext'}};}};
  const storage={getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,v)},locks={request:async(k,o,fn)=>fn()};
  if(mode==='existing')await createStellarAttemptJournal('owner',key.publicKey(),{storage,locks,assertOwner:async()=>{},assertCurrentOwner:()=>{}}).reserve({hash:'aa'.repeat(32),source:key.publicKey(),destination,maxFeeStroops: '100', amount:'1',network:'Test SDF Network ; September 2015'});
  const deps={client:{auth:{},from(name){assert.equal(name,'stellar_accounts');return builder;}},storage,locks,assertSelectedAccount(){},decrypt:async(cipher,owner)=>{decrypted++;assert.equal(owner,'owner');return mode==='wrong-key'?sdk.Keypair.fromRawEd25519Seed(Buffer.alloc(32,9)).secret():key.secret();}};
  const pending=sendAuthenticatedTestnetPayment({ownerId:'owner',source:key.publicKey(),destination,maxFeeStroops: '100', amount:'1'},deps);
  if(['wrong-owner','wrong-key','switch'].includes(mode)){await assert.rejects(pending);assert.equal(sent,0);}else{const result=await pending;assert.equal(result.kind,mode==='existing'?'recovery':'submission');assert.equal(sent,mode==='existing'?0:1);}
  if(mode==='existing'||mode==='wrong-owner')assert.equal(decrypted,0);
  assert.deepEqual(filters,[['user_id','owner'],['public_key',key.publicKey()]]);assert.equal(closed,1);
 }
});

test('full wallet session/journal/sender composition signs with installed SDK offline',async()=>{
 const sdk=require('@stellar/stellar-sdk'),key=sdk.Keypair.fromRawEd25519Seed(Buffer.alloc(32,10)),destination=sdk.Keypair.fromRawEd25519Seed(Buffer.alloc(32,11)).publicKey();
 let stored=null,submits=0,closed=0;
 const session={user:{id:'owner'},access_token:'synthetic',refresh_token:'synthetic-refresh',expires_at:Math.floor(Date.now()/1000)+300};
 const auth={onAuthStateChange:()=>({data:{subscription:{unsubscribe(){closed++;}}}}),getSession:async()=>({data:{session},error:null}),getUser:async()=>({data:{user:{id:'owner'}},error:null})};
 const server={loadAccount:async source=>new sdk.Account(source,'100'),fetchBaseFee:async()=>100,submitTransaction:async tx=>{submits++;assert.ok(stored);assert.equal(tx.source,key.publicKey());assert.equal(tx.operations[0].destination,destination);assert.equal(tx.operations[0].amount,'1.0000001');assert.equal(tx.signatures.length,1);assert.ok(key.verify(tx.hash(),tx.signatures[0].signature.value));return{hash:Buffer.from(tx.hash()).toString('hex'),ledger:42,successful:true};}};
 const config={server,networkPassphrase:sdk.Networks.TESTNET};
 const {EnhancedStellarTransaction:Client}=load('src/services/stellar/enhanced-transaction.ts',{'@stellar/stellar-sdk':sdk,'@/utils/error-tracking':{captureError(){}},'@/lib/stellar/config':config,'./result-code-error':helper});
 const {sendAuthenticatedTestnetPayment}=load('src/services/stellar/authenticated-wallet.ts',{'@stellar/stellar-sdk':sdk,'@/integrations/supabase/client':{supabase:{}},'@/lib/security/encryption':{decryptStellarSecret(){}},'./wallet-session':{captureWalletSession},'./attempt-journal':{createStellarAttemptJournal},'./enhanced-transaction':{EnhancedStellarTransaction:Client}});
 const query={select(){return this;},eq(){return this;},single:async()=>({data:{user_id:'owner',public_key:key.publicKey(),encrypted_secret:'synthetic'},error:null})};
 const result=await sendAuthenticatedTestnetPayment({ownerId:'owner',source:key.publicKey(),destination,maxFeeStroops: '100', amount:'1.0000001'}, {client:{auth,from:()=>query},decrypt:async()=>key.secret(),storage:{getItem:()=>stored,setItem:(k,v)=>{stored=v;}},locks:{request:async(k,o,fn)=>fn()},assertSelectedAccount(){}});
 assert.equal(result.kind,'submission');assert.equal(result.result.success,true);assert.equal(submits,1);assert.equal(closed,1);assert.equal(JSON.parse(stored).hash,result.result.hash);
});

test('both authenticated recovery paths reject saved payment changes during ledger lookup',async()=>{
 const sdk=require('@stellar/stellar-sdk'),source=sdk.Keypair.fromRawEd25519Seed(Buffer.alloc(32,24)).publicKey(),destination=sdk.Keypair.fromRawEd25519Seed(Buffer.alloc(32,25)).publicKey();
 for(const entry of ['read','send'])for(const mode of ['unchanged','removed','hash','destination','amount','network','corrupt','unreadable','owner']){
  let raw=JSON.stringify({version:1,ownerId:'owner',hash:'ab'.repeat(32),source,destination,amount:'1',network:sdk.Networks.TESTNET}),closed=0,changed=false,writes=0,decrypts=0,submits=0;
  let release,entered;const gate=new Promise(resolve=>{release=resolve;}),looking=new Promise(resolve=>{entered=resolve;});
  const assertCurrentOwner=()=>{if(changed&&mode==='owner')throw Error('Owner changed');};
  const wallet=load('src/services/stellar/authenticated-wallet.ts',{
   '@stellar/stellar-sdk':sdk,'@/integrations/supabase/client':{supabase:{}},'@/lib/security/encryption':{decryptStellarSecret(){decrypts++;assert.fail('No decrypt');}},
   './wallet-session':{captureWalletSession:async()=>({assertOwner:async()=>assertCurrentOwner(),assertCurrentOwner,close(){closed++;}})},
   './attempt-journal':{createStellarAttemptJournal},
   './enhanced-transaction':{EnhancedStellarTransaction:class{async reconcileTransaction(hash,attempt){assert.equal(hash,attempt.hash);entered();await gate;return{hash,status:'confirmed',ledger:42};}executeTransaction(){submits++;assert.fail('No submit');}}},
  });
  const query={select(){return this;},eq(){return this;},single:async()=>({data:{user_id:'owner',public_key:source},error:null})};
  const deps={client:{auth:{},from:()=>query},storage:{getItem(){if(changed&&mode==='unreadable')throw Error('Storage denied');return raw;},setItem(){writes++;}},locks:{},assertSelectedAccount(){},decrypt(){decrypts++;assert.fail('No decrypt');}};
  const pending=entry==='read'?wallet.readAuthenticatedTestnetRecovery('owner',source,deps):wallet.sendAuthenticatedTestnetPayment({ownerId:'owner',source,destination,amount:'1',maxFeeStroops:'100'},deps);
  await looking;changed=true;
  if(mode==='removed')raw=null;
  if(mode==='hash')raw=JSON.stringify({...JSON.parse(raw),hash:'cd'.repeat(32)});
  if(mode==='destination')raw=JSON.stringify({...JSON.parse(raw),destination:source});
  if(mode==='amount')raw=JSON.stringify({...JSON.parse(raw),amount:'2'});
  if(mode==='network')raw=JSON.stringify({...JSON.parse(raw),network:sdk.Networks.PUBLIC});
  if(mode==='corrupt')raw='invalid';
  release();
  if(mode==='unchanged')assert.equal((await pending).confirmation.status,'confirmed');
  else await assert.rejects(pending);
  assert.equal(closed,1);assert.equal(writes,0);assert.equal(decrypts,0);assert.equal(submits,0);
 }
});

test('read-only recovery uses saved hash and public columns, rejects stale results',async()=>{
 const sdk=require('@stellar/stellar-sdk'),source=sdk.Keypair.fromRawEd25519Seed(Buffer.alloc(32,12)).publicKey();
 for(const mode of ['empty','pending','switch','wrong-owner']){
  let closed=0,reads=0,stale=false;const filters=[];
  const {readAuthenticatedTestnetRecovery}=load('src/services/stellar/authenticated-wallet.ts',{
   '@stellar/stellar-sdk':sdk,'@/integrations/supabase/client':{supabase:{}},'@/lib/security/encryption':{decryptStellarSecret(){assert.fail('No decrypt');}},
   './wallet-session':{captureWalletSession:async()=>({assertOwner:async()=>{},assertCurrentOwner(){if(stale)throw Error('Changed');},close(){closed++;}})},
   './attempt-journal':{createStellarAttemptJournal:()=>({read:async()=>mode==='empty'?null:{hash:'aa'.repeat(32),source}})},
   './enhanced-transaction':{EnhancedStellarTransaction:class{async reconcileTransaction(hash,attempt){reads++;assert.equal(attempt.hash,hash);assert.equal(attempt.source,source);assert.equal(hash,'aa'.repeat(32));if(mode==='switch')stale=true;return{hash,status:'unresolved'};}executeTransaction(){assert.fail('No submission');}}},
  });
  const query={select(columns){assert.equal(columns,'user_id, public_key');return this;},eq(k,v){filters.push([k,v]);return this;},single:async()=>({error:null,data:{user_id:mode==='wrong-owner'?'other':'owner',public_key:source}})};
  const pending=readAuthenticatedTestnetRecovery('owner',source,{client:{auth:{},from:()=>query},storage:{},locks:{},assertSelectedAccount(){}});
  if(mode==='switch'||mode==='wrong-owner')await assert.rejects(pending);else{const result=await pending;assert.equal(result===null,mode==='empty');}
  assert.equal(reads,mode==='empty'||mode==='wrong-owner'?0:1);assert.equal(closed,1);assert.deepEqual(filters,[['user_id','owner'],['public_key',source]]);
 }
});

test('missing or malformed fee approval rejects before account access',async()=>{
 for(const maxFeeStroops of [undefined,null,100,'0','-1','1.5','1e2','0100','4294967296','9'.repeat(100)]){
  const client=new EnhancedStellarTransaction(async()=>()=>{});let requests=0;
  client.server={loadAccount:async()=>{requests++;throw Error('Forbidden');}};
  const result=await client.executeTransaction(signer('source'),{source:'source',destination:'destination',amount:'1',maxFeeStroops});
  assert.equal(result.success,false);assert.equal(requests,0);assert.equal(result.retryCount,0);
 }
});
test('fee drift and malformed Horizon fees cannot checkpoint, sign or submit',async()=>{
 const sdk=require('@stellar/stellar-sdk'),key=sdk.Keypair.fromRawEd25519Seed(Buffer.alloc(32,13));
 for(const fee of [101,NaN,Infinity,-1,0,1.5,'100',100]){
  let checkpoints=0,submits=0;
  const server={loadAccount:async()=>new sdk.Account(key.publicKey(),'10'),fetchBaseFee:async()=>fee,submitTransaction:async tx=>{submits++;assert.equal(tx.fee,'100');return{hash:Buffer.from(tx.hash()).toString('hex'),ledger:42,successful:true};}};
  const {EnhancedStellarTransaction:Client}=load('src/services/stellar/enhanced-transaction.ts',{'@stellar/stellar-sdk':sdk,'@/utils/error-tracking':{captureError(){}},'@/lib/stellar/config':{server,networkPassphrase:sdk.Networks.TESTNET},'./result-code-error':helper});
  const client=new Client(async()=>{checkpoints++;return()=>{};});
  const result=await client.executeTransaction(key,{source:key.publicKey(),destination:key.publicKey(),amount:'1',maxFeeStroops:'100'});
  assert.equal(result.success,fee===100);assert.equal(checkpoints,fee===100?1:0);assert.equal(submits,fee===100?1:0);
 }
});

test('single-operation fee quote formats XLM exactly and rejects invalid values',async()=>{
 const client=new EnhancedStellarTransaction();
 for(const [fee,xlm] of [[100,'0.0000100'],[1,'0.0000001'],[4294967295,'429.4967295']]){
  client.server={fetchBaseFee:async()=>fee};const quote=await client.getFeeQuote();assert.equal(quote.maxFeeStroops,String(fee));assert.equal(quote.maxFeeXlm,xlm);
 }
 for(const fee of [0,-1,1.1,Infinity,NaN,'100',4294967296]){
  client.server={fetchBaseFee:async()=>fee};await assert.rejects(client.getFeeQuote(),/unavailable/);
 }
});

test('recovery journal rejects invalid amounts on read and reserve without writes',async()=>{
 const source='G'+'A'.repeat(55);
 const base={version:1,ownerId:'owner',hash:'ab'.repeat(32),source,destination:'G'+'B'.repeat(55),network:'Test SDF Network ; September 2015'};
 for(const amount of ['0','0.0000000','-1','1e2','01','1.00000001','922337203685.4775808','9'.repeat(200)]) {
  let writes=0;
  const journal=createStellarAttemptJournal('owner',source,{storage:{getItem:()=>JSON.stringify({...base,amount}),setItem(){writes++;}},locks:{request:async(k,o,fn)=>fn()},assertOwner:async()=>{},assertCurrentOwner:()=>{}});
  await assert.rejects(journal.read(),/recovery unavailable/);
  await assert.rejects(journal.reserve({...base,amount}),/recovery unavailable/);
  assert.equal(writes,0);
 }
 for(const amount of ['0.0000001','922337203685.4775807']) {
  let raw=null;
  const journal=createStellarAttemptJournal('owner',source,{storage:{getItem:()=>raw,setItem(k,v){raw=v;}},locks:{request:async(k,o,fn)=>fn()},assertOwner:async()=>{},assertCurrentOwner:()=>{}});
  await journal.reserve({...base,amount});
  assert.equal((await journal.read()).amount,amount);
 }
});

const {createReviewedPayment}=load('src/services/stellar/reviewed-payment.ts',{});
test('review handoff snapshots only displayed request fields and consumes before await',async()=>{
 const input={ownerId:'owner',source:'source',destination:'recipient',amount:'1',maxFeeStroops:'100',memo:'reviewed',secret:'excluded'};
 let calls=0,received,guard;let finish;
 const assertCurrent=()=>{};
 const review=createReviewedPayment(input,assertCurrent,async(request,assertion)=>{calls++;received=request;guard=assertion;return new Promise(r=>{finish=r;});});
 input.destination='changed';input.amount='999';input.maxFeeStroops='999';input.memo='changed';
 assert.equal(Object.isFrozen(review.request),true);
 assert.equal(review.request.destination,'recipient');assert.equal(review.request.amount,'1');
 assert.equal(review.request.maxFeeStroops,'100');assert.equal(review.request.memo,'reviewed');
 assert.equal('secret' in review.request,false);
 const first=review.confirm();await assert.rejects(review.confirm(),/already used/);
 assert.equal(calls,1);assert.equal(received,review.request);assert.equal(guard,assertCurrent);
 finish('result');assert.equal(await first,'result');
});
test('invalidated review cannot reach submit and cannot be reused',async()=>{
 let calls=0;
 const review=createReviewedPayment({ownerId:'owner',source:'source',destination:'recipient',amount:'1',maxFeeStroops:'100'},()=>{throw Error('Review changed');},async()=>{calls++;});
 await assert.rejects(review.confirm(),/Review changed/);
 await assert.rejects(review.confirm(),/already used/);assert.equal(calls,0);
});
test('ambiguous submit rejection never reuses review',async()=>{
 let calls=0;
 const review=createReviewedPayment({ownerId:'owner',source:'source',destination:'recipient',amount:'1',maxFeeStroops:'100'},()=>{},async()=>{calls++;throw Error('Timeout');});
 await assert.rejects(review.confirm(),/Timeout/);
 await assert.rejects(review.confirm(),/already used/);assert.equal(calls,1);
});

test('review guard reaches real authenticated sender across decrypt and checkpoint waits',async()=>{
 const sdk=require('@stellar/stellar-sdk'),key=sdk.Keypair.fromRawEd25519Seed(Buffer.alloc(32,20));
 const destination=sdk.Keypair.fromRawEd25519Seed(Buffer.alloc(32,21)).publicKey();
 for(const phase of ['unchanged','decrypt','checkpoint']) {
  let stale=false,stored=null,submits=0,closed=0,decrypts=0;
  const assertReview=()=>{if(stale)throw Error('Review changed');};
  const session={user:{id:'owner'},access_token:'synthetic',refresh_token:'synthetic-refresh',expires_at:Math.floor(Date.now()/1000)+300};
  const auth={onAuthStateChange:()=>({data:{subscription:{unsubscribe(){closed++;}}}}),getSession:async()=>({data:{session},error:null}),getUser:async()=>({data:{user:{id:'owner'}},error:null})};
  const server={loadAccount:async source=>new sdk.Account(source,'100'),fetchBaseFee:async()=>100,submitTransaction:async tx=>{submits++;assert.equal(tx.operations[0].destination,destination);assert.equal(tx.operations[0].amount,'1.0000001');assert.equal(tx.fee,'100');assert.ok(key.verify(tx.hash(),tx.signatures[0].signature.value));return{hash:Buffer.from(tx.hash()).toString('hex'),ledger:42,successful:true};}};
  const {EnhancedStellarTransaction:Client}=load('src/services/stellar/enhanced-transaction.ts',{'@stellar/stellar-sdk':sdk,'@/utils/error-tracking':{captureError(){}},'@/lib/stellar/config':{server,networkPassphrase:sdk.Networks.TESTNET},'./result-code-error':helper});
  const {sendAuthenticatedTestnetPayment}=load('src/services/stellar/authenticated-wallet.ts',{'@stellar/stellar-sdk':sdk,'@/integrations/supabase/client':{supabase:{}},'@/lib/security/encryption':{decryptStellarSecret(){}},'./wallet-session':{captureWalletSession},'./attempt-journal':{createStellarAttemptJournal},'./enhanced-transaction':{EnhancedStellarTransaction:Client}});
  const query={select(){return this;},eq(){return this;},single:async()=>({data:{user_id:'owner',public_key:key.publicKey(),encrypted_secret:'synthetic'},error:null})};
  const input={ownerId:'owner',source:key.publicKey(),destination,amount:'1.0000001',maxFeeStroops:'100'};
  const review=createReviewedPayment(input,assertReview,(request,guard)=>sendAuthenticatedTestnetPayment(request,{
   client:{auth,from:()=>query},decrypt:async()=>{decrypts++;if(phase==='decrypt')stale=true;return key.secret();},
   storage:{getItem:()=>stored,setItem(k,v){stored=v;}},locks:{request:async(k,o,fn)=>{await fn();if(phase==='checkpoint')stale=true;}},assertSelectedAccount:guard,
  }));
  input.destination=key.publicKey();input.amount='9';input.maxFeeStroops='999';
  if(phase==='unchanged'){const result=await review.confirm();assert.equal(result.result.success,true);assert.equal(submits,1);assert.equal(JSON.parse(stored).destination,destination);}
  else {await assert.rejects(review.confirm(),/Review changed/);assert.equal(submits,0);assert.equal(stored!==null,phase==='checkpoint');}
  await assert.rejects(review.confirm(),/already used/);assert.equal(decrypts,1);assert.equal(closed,1);
 }
});

test('reservation checkpoint receives exact unsigned SDK envelope before signing and cannot trigger retry',async()=>{
 const sdk=require('@stellar/stellar-sdk');
 const {deriveTestnetReservation}=load('src/services/stellar/reservation-intent.ts',{'@stellar/stellar-sdk':sdk});
 for(const mode of ['reserved','lost-response']){
  const key=sdk.Keypair.random(),destination=sdk.Keypair.random().publicKey();let captured,submitted,signs=0,checkpoints=0;
  const original=key.sign.bind(key);key.sign=(...args)=>{signs++;return original(...args);};
  const server={loadAccount:async()=>new sdk.Account(key.publicKey(),'10'),fetchBaseFee:async()=>100,submitTransaction:async tx=>{submitted=tx;return{hash:Buffer.from(tx.hash()).toString('hex'),ledger:42,successful:true};}};
  const {EnhancedStellarTransaction:Client}=load('src/services/stellar/enhanced-transaction.ts',{'@stellar/stellar-sdk':sdk,'@/utils/error-tracking':{captureError(){}},'@/lib/stellar/config':{server,networkPassphrase:sdk.Networks.TESTNET},'./result-code-error':helper});
  const review={source:key.publicKey(),destination,amount:'1.0000001',maxFeeStroops:'100'};
  const client=new Client(async(attempt,envelope)=>{checkpoints++;captured={attempt,envelope,signs};if(mode==='lost-response')throw Error('network timeout');return()=>{};});
  const result=await client.executeTransaction(key,review);
  assert.equal(checkpoints,1);assert.equal(captured.signs,0);
  const unsigned=sdk.TransactionBuilder.fromXDR(captured.envelope,sdk.Networks.TESTNET);assert.equal(unsigned.signatures.length,0);
  const intent=deriveTestnetReservation(captured.envelope,review,Math.floor(Date.now()/1000));assert.equal(intent.hash,captured.attempt.hash);assert.equal(intent.sourceSequence,'11');
  if(mode==='reserved'){assert.equal(result.success,true);assert.equal(Buffer.from(submitted.hash()).toString('hex'),intent.hash);assert.equal(submitted.signatures.length,1);assert.equal(signs,1);}
  else{assert.equal(result.reconciliationRequired,true);assert.equal(signs,0);assert.equal(submitted,undefined);}
 }
});

test('durable wallet path retains local hold on lost reservation reply and gates SDK signing',async()=>{
 for(const mode of ['reserved','lost','stale']){
 const sdk=require('@stellar/stellar-sdk'),key=sdk.Keypair.fromRawEd25519Seed(Buffer.alloc(32,10)),destination=sdk.Keypair.fromRawEd25519Seed(Buffer.alloc(32,11)).publicKey();
 let stored=null,submits=0,closed=0,reserves=0,stale=false;
 const session={user:{id:'owner'},access_token:'synthetic',refresh_token:'synthetic-refresh',expires_at:Math.floor(Date.now()/1000)+300};
 const auth={onAuthStateChange:()=>({data:{subscription:{unsubscribe(){closed++;}}}}),getSession:async()=>({data:{session},error:null}),getUser:async()=>({data:{user:{id:'owner'}},error:null})};
 const server={loadAccount:async source=>new sdk.Account(source,'100'),fetchBaseFee:async()=>100,submitTransaction:async tx=>{submits++;assert.ok(stored);assert.equal(tx.source,key.publicKey());assert.equal(tx.operations[0].destination,destination);assert.equal(tx.operations[0].amount,'1.0000001');assert.equal(tx.signatures.length,1);assert.ok(key.verify(tx.hash(),tx.signatures[0].signature.value));return{hash:Buffer.from(tx.hash()).toString('hex'),ledger:42,successful:true};}};
 const config={server,networkPassphrase:sdk.Networks.TESTNET};
 const {EnhancedStellarTransaction:Client}=load('src/services/stellar/enhanced-transaction.ts',{'@stellar/stellar-sdk':sdk,'@/utils/error-tracking':{captureError(){}},'@/lib/stellar/config':config,'./result-code-error':helper});
 const {sendDurableAuthenticatedTestnetPayment}=load('src/services/stellar/authenticated-wallet.ts',{'@stellar/stellar-sdk':sdk,'@/integrations/supabase/client':{supabase:{}},'@/lib/security/encryption':{decryptStellarSecret(){}},'./wallet-session':{captureWalletSession},'./attempt-journal':{createStellarAttemptJournal},'./enhanced-transaction':{EnhancedStellarTransaction:Client}});
 const query={select(){return this;},eq(){return this;},single:async()=>({data:{user_id:'owner',public_key:key.publicKey(),encrypted_secret:'synthetic'},error:null})};
 const result=await sendDurableAuthenticatedTestnetPayment({ownerId:'owner',source:key.publicKey(),destination,maxFeeStroops: '100', amount:'1.0000001'}, {client:{auth,from:()=>query},decrypt:async()=>key.secret(),storage:{getItem:()=>stored,setItem:(k,v)=>{stored=v;}},locks:{request:async(k,o,fn)=>fn()},assertSelectedAccount(){if(stale)throw Error('stale');},durableCheckpoint:async(attempt,envelope)=>{reserves++;assert.ok(stored);assert.equal(sdk.TransactionBuilder.fromXDR(envelope,sdk.Networks.TESTNET).signatures.length,0);if(mode==='lost')throw Error('lost');if(mode==='stale')stale=true;return()=>{};}}).catch(error=>({kind:'rejected',error}));
 assert.equal(reserves,1);assert.equal(closed,1);assert.ok(stored);assert.equal(submits,mode==='reserved'?1:0);if(mode==='reserved'){assert.equal(result.result.success,true);assert.equal(JSON.parse(stored).hash,result.result.hash);}else if(mode==='lost'){assert.equal(result.kind,'recovery-required');assert.equal(result.attempt.hash,JSON.parse(stored).hash);}else assert.equal(result.kind,'rejected');
 }
});
test('durable reviewed controller composes authenticated reserve, SDK sender and bound recovery without replay',async()=>{
 const sdk=require('@stellar/stellar-sdk');
 for(const mode of ['confirmed','lost-reservation','lost-submit','wrong-recovery','stale','memo','receipt-write-fail']){
 const key=sdk.Keypair.random(),destination=sdk.Keypair.random().publicKey();const records=new Map();let stored=null,submits=0,reserves=0,recoveries=0,decrypts=0,stale=false,retainedHash,recoveryId;
 const session={user:{id:'owner'},access_token:'synthetic',refresh_token:'synthetic-refresh',expires_at:Math.floor(Date.now()/1000)+300};
 const auth={onAuthStateChange:()=>({data:{subscription:{unsubscribe(){}}}}),getSession:async()=>({data:{session},error:null}),getUser:async()=>({data:{user:{id:'owner'}},error:null})};
 const server={loadAccount:async()=>new sdk.Account(key.publicKey(),'100'),fetchBaseFee:async()=>100,submitTransaction:async tx=>{submits++;assert.ok([...records.keys()].some(k=>k.endsWith(':receipt')));if(mode==='lost-submit')throw Error('lost');return{hash:Buffer.from(tx.hash()).toString('hex'),ledger:42,successful:true};}};
 const sender=load('src/services/stellar/enhanced-transaction.ts',{'@stellar/stellar-sdk':sdk,'@/utils/error-tracking':{captureError(){}},'@/lib/stellar/config':{server,networkPassphrase:sdk.Networks.TESTNET},'./result-code-error':helper});
 const wallet=load('src/services/stellar/authenticated-wallet.ts',{'@stellar/stellar-sdk':sdk,'@/integrations/supabase/client':{supabase:{}},'@/lib/security/encryption':{decryptStellarSecret(){}},'./wallet-session':{captureWalletSession},'./attempt-journal':{createStellarAttemptJournal},'./enhanced-transaction':sender});
 const intent=load('src/services/stellar/reservation-intent.ts',{'@stellar/stellar-sdk':sdk});const checkpoint=load('src/services/stellar/durable-checkpoint.ts',{'./reservation-intent':intent});const review=load('src/services/stellar/reviewed-payment.ts',{});
 const authenticated=load('src/services/stellar/authenticated-payment-transport.ts',{'./wallet-session':{captureWalletSession}},{AbortController,setTimeout,clearTimeout});
 const recovery=load('src/services/stellar/authenticated-payment-recovery.ts',{'./authenticated-payment-transport':authenticated});
 const saved=load('src/services/stellar/saved-payment.ts',{'./wallet-session':{captureWalletSession},'./attempt-journal':{createStellarAttemptJournal},'./authenticated-payment-recovery':recovery});
 const controller=load('src/services/stellar/durable-reviewed-payment.ts',{'./reviewed-payment':review,'./durable-checkpoint':checkpoint,'./authenticated-wallet':wallet,'./authenticated-payment-transport':authenticated,'./saved-payment':saved});
 const query={select(){return this;},eq(){return this;},single:async()=>({data:{user_id:'owner',public_key:key.publicKey(),encrypted_secret:'synthetic'},error:null})};
 const transport=async(operation,context)=>{context.assertCurrent();assert.equal(context.token,'synthetic');if(operation.kind==='reserve'){reserves++;assert.ok(stored);const derived=intent.deriveTestnetReservation(operation.envelope,operation.review,Math.floor(Date.now()/1000));retainedHash=derived.hash;if(mode==='lost-reservation')throw Error('lost');if(mode==='stale')stale=true;return{kind:'reserved',attemptId:'11111111-1111-4111-8111-111111111111',intent:derived};}recoveries++;recoveryId=operation.attemptId;return ['lost-reservation','receipt-write-fail'].includes(mode)?{status:'unresolved'}:{status:'confirmed',attemptId:'11111111-1111-4111-8111-111111111111',hash:mode==='wrong-recovery'?'cd'.repeat(32):retainedHash,ledger:42};};
 const makeFlow=()=>controller.createDurableReviewedPayment({ownerId:'owner',source:key.publicKey(),destination,amount:'1',maxFeeStroops:'100',memo:mode==='memo'?'unsupported':undefined},{wallet:{client:{auth,from:()=>query},decrypt:async()=>{decrypts++;return key.secret();},storage:{getItem:k=>records.get(k)??null,setItem:(k,v)=>{if(mode==='receipt-write-fail'&&k.endsWith(':receipt'))throw Error('storage unavailable');records.set(k,v);if(!k.endsWith(':receipt'))stored=v;},removeItem:k=>{records.delete(k);}},locks:{request:async(k,o,fn)=>fn()},assertSelectedAccount(){if(stale)throw Error('stale');}},transport,signal:new AbortController().signal,assertCurrentReview(){},wait:async()=>{}});
 const flow=makeFlow();
 if(['stale','memo'].includes(mode))await assert.rejects(flow.confirm());else{const result=await flow.confirm();assert.equal(result.status,['confirmed','lost-submit'].includes(mode)?'confirmed':'unresolved');}
 await assert.rejects(flow.confirm(),/already used/);assert.equal(reserves,mode==='memo'?0:1);assert.equal(submits,['lost-reservation','stale','memo','receipt-write-fail'].includes(mode)?0:1);assert.equal(recoveries,['stale','memo'].includes(mode)?0:mode==='wrong-recovery'?8:1);if(recoveries)assert.equal(recoveryId,['lost-reservation','receipt-write-fail'].includes(mode)?undefined:'11111111-1111-4111-8111-111111111111');if(mode==='memo'){assert.equal(decrypts,0);assert.equal(stored,null);}else assert.ok(stored);if(mode!=='memo')assert.equal(records.size>0,!['confirmed','lost-submit'].includes(mode));
 if(['confirmed','lost-submit','wrong-recovery'].includes(mode)){const before={submits,reserves,decrypts};const reloaded=await makeFlow().confirm();assert.equal(reloaded.status,mode==='wrong-recovery'?'unresolved':'confirmed');assert.equal(recoveryId,'11111111-1111-4111-8111-111111111111');/* A settled payment frees the wallet for a new one; an open one is only checked. */const sent=mode==='wrong-recovery'?0:1;assert.deepEqual({submits,reserves,decrypts},{submits:before.submits+sent,reserves:before.reserves+sent,decrypts:before.decrypts+sent});}

 }
});
