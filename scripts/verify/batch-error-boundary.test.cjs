const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const root = path.resolve(__dirname, '../..');
function compile(file, dependencies) {
  const output = ts.transpileModule(fs.readFileSync(path.join(root, file), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports = {};
  vm.runInNewContext(output, { exports, console: { error() {} }, require(name) {
    assert.ok(Object.hasOwn(dependencies, name), `Unapproved import: ${name}`);
    return dependencies[name];
  } }, { filename: file, timeout: 1000 });
  return exports;
}
const helper = compile('src/utils/error-message.ts', {});
function fixture(thrown) {
  const states = [], mutations = [], errors = [], successes = [];
  let sends = 0;
  const hook = compile('src/hooks/useBatchTransfers.ts', {
    react: { useState(initial) { const index = states.length; states.push(initial); return [initial, value => { states[index] = typeof value === 'function' ? value(states[index]) : value; }]; } },
    '@tanstack/react-query': { useQueryClient: () => ({ invalidateQueries() {} }), useMutation(options) { mutations.push(options); return { mutate() {}, isPending: false }; } },
    sonner: { toast: { error: value => errors.push(value), success: value => successes.push(value) } },
    '@/lib/stellar': { stellar: { async sendPayment() { sends++; throw thrown; } } },
    '@/services/batchTransferService': { createBatchTransferRecord() { throw Error('Unexpected database operation'); }, createBatchTransferItems() { throw Error('Unexpected database operation'); } },
    '@/utils/error-message': helper,
  });
  hook.useBatchTransfers();
  return { states, mutations, errors, successes, sends: () => sends };
}
for (const [name, thrown, expected] of [
  ['null', null, 'Unknown error'],
  ['undefined', undefined, 'Unknown error'],
  ['numeric message', { message: 42 }, 'Unknown error'],
  ['SDK error', new Error('SDK failure'), 'SDK failure'],
  ['throwing getter', Object.defineProperty({}, 'message', { get() { throw Error('getter'); } }), 'Unknown error'],
]) {
  test(`batch failure preserves original rejection and clears sending: ${name}`, async () => {
    const f = fixture(thrown);
    let rejected = false;
    try { await f.mutations[1].mutationFn([{ destination: 'synthetic', amount: '1' }, { destination: 'never-reached', amount: '2' }]); }
    catch (error) { rejected = true; assert.equal(error, thrown); }
    assert.equal(rejected, true);
    assert.equal(f.sends(), 1);
    assert.equal(f.states[0], false);
    assert.equal(f.states[1], expected === 'Unknown error' ? 'Failed to send batch payments' : expected);
    assert.equal(f.states[2], 0);
    assert.deepEqual(f.successes, []);
    assert.deepEqual(f.errors, [`Batch payment failed: ${expected}`]);
    assert.doesNotThrow(() => f.mutations[1].onError(thrown));
    assert.doesNotThrow(() => f.mutations[0].onError(thrown));
    assert.equal(f.errors[2], `Failed to create batch transfer: ${expected}`);
  });
}
