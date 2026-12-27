// @vitest-environment node
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { Keypair } from '@stellar/stellar-sdk';

// Real payments of free test XLM on the Stellar test network, through the real
// browser and server code. Run with: npm run test:testnet
vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));
vi.mock('@/utils/error-tracking', () => ({ captureError() {} }));
import { server } from '@/lib/stellar/config';
import { createPaymentHarness } from './support/paymentHarness';

const alice = '11111111-1111-4111-8111-111111111111';
const sender = Keypair.random(), receiver = Keypair.random();
let harness: Awaited<ReturnType<typeof createPaymentHarness>>;
let browser: ReturnType<typeof harness.createBrowser>;
const hashes = new Set<string>();
let expected = 0n;

const stroops = async (account: string) => {
  const native = (await server.loadAccount(account)).balances.find(item => item.asset_type === 'native');
  return BigInt((native?.balance ?? '0').replace('.', ''));
};
const sleep = (ms: number) => new Promise(resolve => { setTimeout(resolve, ms); });

beforeAll(async () => {
  for (const key of [sender, receiver]) {
    const response = await fetch(`https://friendbot.stellar.org/?addr=${key.publicKey()}`);
    if (!response.ok) throw new Error(`Friendbot answered ${response.status}`);
  }
  harness = await createPaymentHarness(fetch);
  await harness.allow(alice);
  browser = harness.createBrowser(alice, sender);
  await browser.prove();
  expected = await stroops(receiver.publicKey());
}, 120_000);
afterAll(() => harness?.close());

async function pay(xlm: string) {
  const result = await browser.pay(receiver.publicKey(), xlm);
  expect(result).toMatchObject({ status: 'confirmed', previous: false });
  if (!('ledger' in result)) throw new Error('No ledger');
  expect(hashes.has(result.hash)).toBe(false);
  hashes.add(result.hash);
  expected += BigInt(Math.round(Number(xlm) * 1e7));
  const record = await server.transactions().transaction(result.hash).call();
  expect([record.successful, record.ledger_attr]).toEqual([true, result.ledger]);
  return result;
}

it('confirms 20 payments in a row with correct receipts', async () => {
  for (let i = 1; i <= 20; i++) {
    const { hash, ledger } = await pay(`1.${String(i).padStart(7, '0')}`);
    console.log(`${i}/20 ledger ${ledger} https://stellar.expert/explorer/testnet/tx/${hash}`);
  }
  expect(await stroops(receiver.publicKey())).toBe(expected);
  expect(browser.records.size).toBe(0);
}, 600_000);

it('shows the payments in the history of both wallets', async () => {
  for (const key of [sender, receiver]) {
    const page = await server.payments().forAccount(key.publicKey()).order('desc').limit(20).call();
    expect(new Set(page.records.map(record => record.transaction_hash))).toEqual(hashes);
  }
}, 60_000);

it('finds a payment whose reply was lost, without paying twice', async () => {
  const submit = server.submitTransaction.bind(server);
  const spy = vi.spyOn(server, 'submitTransaction').mockImplementationOnce(async tx => { await submit(tx); throw new Error('timeout'); });
  const first = await browser.pay(receiver.publicKey(), '2');
  spy.mockRestore();
  let status: string = first.status;
  for (let i = 0; i < 10 && status === 'unresolved'; i++) {
    await sleep(2000);
    status = (await browser.check())?.confirmation.status ?? 'missing';
  }
  expect(status).toBe('confirmed');
  expected += 20_000_000n;
  expect(await stroops(receiver.publicKey())).toBe(expected);
}, 120_000);

it('blocks a new payment while a dropped one is open, then releases it when it expired', async () => {
  const spy = vi.spyOn(server, 'submitTransaction').mockRejectedValueOnce(new Error('network'));
  expect((await browser.pay(receiver.publicKey(), '3')).status).toBe('unresolved');
  spy.mockRestore();
  expect(await browser.pay(receiver.publicKey(), '3')).toMatchObject({ status: 'unresolved', previous: true });
  let status = 'unresolved';
  for (let i = 0; i < 30 && status === 'unresolved'; i++) { // The time limit is 5 minutes, plus a margin.
    await sleep(20_000);
    status = (await browser.check())?.confirmation.status ?? 'missing';
  }
  expect(status).toBe('expired');
  expect(await stroops(receiver.publicKey())).toBe(expected);
  await pay('3.0000001');
  expect(await stroops(receiver.publicKey())).toBe(expected);
}, 720_000);
