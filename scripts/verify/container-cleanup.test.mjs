import { test } from 'node:test';
import assert from 'node:assert/strict';
import { waitForRemoval } from './container-cleanup.mjs';

test('waits for a container that is still being removed', async () => {
  const listings = ['abc', 'abc', ''];
  assert.equal(await waitForRemoval(async () => listings.shift(), { intervalMs: 1 }), '');
  assert.equal(listings.length, 0);
});
test('still reports a container that is never removed', async () => {
  assert.equal(await waitForRemoval(async () => 'abc', { timeoutMs: 20, intervalMs: 1 }), 'abc');
});
test('does not hide a failing listing', async () => {
  await assert.rejects(waitForRemoval(async () => { throw new Error('docker failed'); }), /docker failed/);
});
