const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
function load(file, imports) {
  const source = fs.readFileSync(path.resolve(__dirname, '../..', file), 'utf8');
  const exports = {};
  const output = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  vm.runInNewContext(output, { exports, require(name) { assert.ok(Object.hasOwn(imports, name), name); return imports[name]; } }, { timeout: 1000 });
  return exports;
}
const helper = load('src/services/stellar/result-code-error.ts', {});
const signer = source => ({ canSign: () => true, publicKey: () => source });
const networkConfig = load('src/lib/stellar/config.ts', {
  'stellar-sdk': {
    Horizon: { Server: class { constructor(url) { this.url = url; } } },
    Networks: { TESTNET: 'Test SDF Network ; September 2015', PUBLIC: 'forbidden-public-network' },
  },
});
let telemetryFailure = false;
const { EnhancedStellarTransaction } = load('src/services/stellar/enhanced-transaction.ts', {
  'stellar-sdk': {}, '@/utils/error-tracking': { captureError() { if (telemetryFailure) throw Error('Reporting failed'); } }, '@/lib/stellar/config': networkConfig, './result-code-error': helper,
});
test('enhanced sender uses the shared testnet server and passphrase', () => {
  const client = new EnhancedStellarTransaction();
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
    client.maxRetries = 3;
    client.server = { async loadAccount() { calls++; throw error; } };
    const result = await client.executeTransaction(signer('synthetic'), { source: 'synthetic', destination: 'synthetic', amount: '1' });
    assert.equal(result.success, false);
    assert.equal(result.error, 'An unknown error occurred');
    assert.equal(result.retryCount, 1);
    assert.equal(calls, 1);
  });
}

test('telemetry failure cannot replace the transaction failure result', async () => {
  const client = Object.create(EnhancedStellarTransaction.prototype);
  client.maxRetries = 3;
  client.server = { async loadAccount() { throw Error('支付失败'); } };
  telemetryFailure = true;
  try {
    const result = await client.executeTransaction(signer('synthetic'), { source: 'synthetic', destination: 'synthetic', amount: '1' });
    assert.equal(result.success, false);
    assert.equal(result.error, '支付失败');
    assert.equal(result.retryCount, 1);
  } finally { telemetryFailure = false; }
});

for (const rejection of [Error('timeout'), Error('ECONNRESET'), null, envelope({ transaction: 'tx_bad_seq' })]) {
  test('submission failure preserves hash and never rebuilds or resubmits', async () => {
    let builds = 0, submissions = 0, loads = 0, signs = 0;
    const signed = { sign() { signs++; }, hash() { return Buffer.from('ab'.repeat(32), 'hex'); } };
    const sdk = {
      TransactionBuilder: class {
        addOperation() { return this; }
        build() { builds++; return signed; }
      },
      Operation: { payment: value => value }, Asset: { native: () => 'native' },
    };
    const { EnhancedStellarTransaction: Client } = load('src/services/stellar/enhanced-transaction.ts', {
      'stellar-sdk': sdk, '@/utils/error-tracking': { captureError() {} },
      '@/lib/stellar/config': networkConfig, './result-code-error': helper,
    });
    const client = new Client();
    client.server = {
      async loadAccount() { loads++; return {}; }, async fetchBaseFee() { return 100; },
      async submitTransaction() { submissions++; throw rejection; },
    };
    const result = await client.executeTransaction(signer('source'), { source: 'source', destination: 'destination', amount: '1', maxRetries: 3 });
    assert.equal(result.success, false);
    assert.equal(result.reconciliationRequired, true);
    assert.equal(result.hash, 'ab'.repeat(32));
    assert.equal(loads, 1); assert.equal(builds, 1); assert.equal(signs, 1); assert.equal(submissions, 1);
  });
}

test('installed SDK public-only and wrong-source keys are rejected before network access', async () => {
  const { Keypair } = require('stellar-sdk');
  const a = Keypair.fromRawEd25519Seed(Buffer.alloc(32, 1));
  const b = Keypair.fromRawEd25519Seed(Buffer.alloc(32, 2));
  for (const key of [Keypair.fromPublicKey(a.publicKey()), b, null, {}]) {
    const client = new EnhancedStellarTransaction();
    let requests = 0;
    client.server = { async loadAccount() { requests++; throw Error('Network forbidden'); } };
    const result = await client.executeTransaction(key, { source: a.publicKey(), destination: b.publicKey(), amount: '1' });
    assert.equal(result.success, false);
    assert.equal(result.retryCount, 0);
    assert.equal(requests, 0);
  }
});

test('caller mutation cannot replace source or payment details after account load starts', async () => {
  const { Asset, Keypair } = require('stellar-sdk');
  const asset = new Asset('USD', Keypair.fromRawEd25519Seed(Buffer.alloc(32, 3)).publicKey());
  let release;
  const waiting = new Promise(resolve => { release = resolve; });
  let payment;
  const sdk = {
    TransactionBuilder: class {
      addOperation(value) { payment = value; return this; }
      build() { return { sign() {}, hash() { return Buffer.from('cd'.repeat(32), 'hex'); } }; }
    },
    Operation: { payment: value => value }, Asset,
  };
  const { EnhancedStellarTransaction: Client } = load('src/services/stellar/enhanced-transaction.ts', {
    'stellar-sdk': sdk, '@/utils/error-tracking': { captureError() {} }, '@/lib/stellar/config': networkConfig, './result-code-error': helper,
  });
  const client = new Client();
  client.server = { async loadAccount(source) { assert.equal(source, 'source'); await waiting; return {}; }, async fetchBaseFee() { return 100; }, async submitTransaction() { return { hash: 'cd'.repeat(32), ledger: 42, successful: true }; } };
  const options = { source: 'source', destination: 'original', amount: '1', asset };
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
    const client = new EnhancedStellarTransaction(), hash = 'ab'.repeat(32);
    client.server = { transactions() { return { transaction(value) { assert.equal(value, hash); return { async call() { return { hash, ledger_attr: 12, successful }; } }; } }; } };
    const result = await client.reconcileTransaction(hash);
    assert.equal(result.status, successful ? 'confirmed' : 'failed');
    assert.equal(result.hash, hash); assert.equal(result.ledger, 12);
  });
}
for (const response of [null, {}, { hash: 'cd'.repeat(32), ledger_attr: 12, successful: true }, { hash: 'ab'.repeat(32), ledger_attr: 0, successful: true }, { hash: 'ab'.repeat(32), ledger_attr: 12, successful: 'true' }, { hash: 'ab'.repeat(32), ledger: 12, successful: true }]) {
  test('malformed or mismatched reconciliation evidence stays unresolved', async () => {
    const client = new EnhancedStellarTransaction();
    client.server = { transactions: () => ({ transaction: () => ({ call: async () => response }) }) };
    assert.equal((await client.reconcileTransaction('ab'.repeat(32))).status, 'unresolved');
  });
}
for (const error of [{ response: { status: 404 } }, Error('timeout')]) {
  test('missing record or network failure never authorizes a resend', async () => {
    const client = new EnhancedStellarTransaction();
    client.server = { transactions: () => ({ transaction: () => ({ call: async () => { throw error; } }) }) };
    assert.equal((await client.reconcileTransaction('ab'.repeat(32))).status, 'unresolved');
  });
}
test('invalid reconciliation hash is rejected without requesting Horizon', async () => {
  const client = new EnhancedStellarTransaction();
  let calls = 0; client.server = { transactions() { calls++; throw Error('Forbidden'); } };
  await assert.rejects(client.reconcileTransaction('../accounts'), /Invalid transaction hash/);
  assert.equal(calls, 0);
});

test('installed Horizon SDK transforms raw ledger responses through an offline transport', async () => {
  const { Horizon } = require('stellar-sdk');
  const originalAdapter = Horizon.AxiosClient.defaults.adapter;
  const hash = 'ab'.repeat(32);
  let requests = 0;
  try {
    for (const successful of [true, false]) {
      Horizon.AxiosClient.defaults.adapter = async config => {
        requests++;
        assert.equal(config.method, 'get');
        const url = new URL(config.url);
        assert.equal(url.origin, 'https://horizon-testnet.stellar.org');
        assert.equal(url.pathname, `/transactions/${hash}`);
        return { status: 200, statusText: 'OK', headers: {}, config, data: {
          hash, ledger: 42, successful,
          _links: { ledger: { href: 'https://horizon-testnet.stellar.org/ledgers/42' } },
        } };
      };
      const client = new EnhancedStellarTransaction();
      client.server = new Horizon.Server('https://horizon-testnet.stellar.org');
      const result = await client.reconcileTransaction(hash);
      assert.equal(result.status, successful ? 'confirmed' : 'failed');
      assert.equal(result.ledger, 42);
    }
    assert.equal(requests, 2);
  } finally { Horizon.AxiosClient.defaults.adapter = originalAdapter; }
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
        build() { builds++; return { sign() {}, hash() { return Buffer.from('ab'.repeat(32), 'hex'); } }; }
      },
      Operation: { payment: value => value }, Asset: { native: () => 'native' },
    };
    const { EnhancedStellarTransaction: Client } = load('src/services/stellar/enhanced-transaction.ts', {
      'stellar-sdk': sdk, '@/utils/error-tracking': { captureError() {} },
      '@/lib/stellar/config': networkConfig, './result-code-error': helper,
    });
    const client = new Client();
    client.server = { loadAccount: async () => ({}), fetchBaseFee: async () => 100,
      submitTransaction: async () => { submissions++; return response; } };
    const result = await client.executeTransaction(signer('source'), { source: 'source', destination: 'destination', amount: '1' });
    const expected = response?.hash === 'ab'.repeat(32) && response?.ledger === 42 && response?.successful === true;
    assert.equal(result.success, expected);
    assert.equal(result.hash, 'ab'.repeat(32));
    assert.equal(result.reconciliationRequired, expected ? undefined : true);
    assert.equal(builds, 1); assert.equal(submissions, 1);
  });
}

test('invalid payment amounts and unbounded retries fail before network access', async () => {
  const amounts = [undefined, null, 1, '', '0', '0.0000000', '-1', 'NaN', 'Infinity', '1e2', ' 1', '1 ', '1abc', '01', '.1', '1.', '0.00000001', '922337203685.4775808', '9'.repeat(200)];
  for (const options of [...amounts.map(amount => ({ amount })), ...[Infinity, NaN, -1, 4, 1.5, '3'].map(maxRetries => ({ amount: '1', maxRetries }))]) {
    const client = new EnhancedStellarTransaction();
    let requests = 0;
    client.server = { async loadAccount() { requests++; throw Error('Network forbidden'); } };
    const result = await client.executeTransaction(signer('source'), { source: 'source', destination: 'destination', ...options });
    assert.equal(result.success, false); assert.equal(result.retryCount, 0); assert.equal(requests, 0);
  }
});
test('exact minimum and maximum amounts and bounded retries reach preparation unchanged', async () => {
  for (const amount of ['0.0000001', '1', '1.0000000', '922337203685.4775807']) {
    for (const maxRetries of [0, 3]) {
      const client = new EnhancedStellarTransaction();
      let requests = 0;
      client.server = { async loadAccount() { requests++; throw Error('Stop at offline preparation'); } };
      const result = await client.executeTransaction(signer('source'), { source: 'source', destination: 'destination', amount, maxRetries });
      assert.equal(requests, 1); assert.equal(result.error, 'Stop at offline preparation');
    }
  }
});
