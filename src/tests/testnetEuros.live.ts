// @vitest-environment node
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { Keypair, Networks, TransactionBuilder } from '@stellar/stellar-sdk';

// Real payments of test euros on the Stellar test network, through the real
// browser and server code. Run with: npm run test:testnet
vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));
vi.mock('@/utils/error-tracking', () => ({ captureError() {} }));
import { server } from '@/lib/stellar/config';
import { buildEuroPayment } from '@/services/stellar/euro-payment';
import { createPaymentHarness } from './support/paymentHarness';

const [ana, ben] = [1, 2].map(n => `${String(n).repeat(8)}-1111-4111-8111-111111111111`);
const [anaKey, benKey, treasury] = [0, 1, 2].map(() => Keypair.random());
const ledger = { loseReply: false, drop: false, /** Drops only this one of the coming submissions. */ dropAt: 0 };
let h: Awaited<ReturnType<typeof createPaymentHarness>>;
let phone: ReturnType<typeof h.createBrowser>, other: ReturnType<typeof h.createBrowser>;
let expected = 2_500_000_000n;

const units = async (id: string) => (await phone.euros().readAccount(id))!.euros;
const pay = (amount: string, from = phone, to = benKey) => from.euros().pay({ ownerId: from === phone ? ana : ben,
  source: from.source, destination: to.publicKey(), amount }, () => {});

beforeAll(async () => {
  h = await createPaymentHarness((async (url: string, init?: RequestInit) => {
    const submits = init?.method === 'POST' && url.endsWith('/transactions');
    if (submits && ledger.drop) throw new TypeError('network');
    if (submits && ledger.dropAt > 0 && --ledger.dropAt === 0) throw new TypeError('network');
    const response = await fetch(url, init);
    if (submits && ledger.loseReply) throw new TypeError('network');
    return response;
  }) as typeof fetch, treasury);
  phone = h.createBrowser(ana, anaKey); other = h.createBrowser(ben, benKey);
  await h.allow(ana); await h.allow(ben);
  // Alprax's own account and its helpers are opened on the way.
  await phone.euros().open(ana, phone.source);
  await other.euros().open(ben, other.source);
}, 180_000);
afterAll(() => h?.close());

it('opens accounts with euros and no XLM', async () => {
  const account = await server.loadAccount(phone.source);
  expect(account.balances.map(b => [b.asset_type === 'native' ? 'XLM' : 'EUR', Number(b.balance)])).toEqual([['EUR', 250], ['XLM', 0]]);
  expect(account.signers.map(s => s.key).sort()).toEqual([phone.source, treasury.publicKey()].sort());
}, 60_000);

it('opens accounts for five people at the same moment', async () => {
  const people = [3, 4, 5, 6, 7].map(n => ({ owner: `${String(n).repeat(8)}-1111-4111-8111-111111111111`, key: Keypair.random() }));
  await Promise.all(people.map(({ owner, key }) => h.createBrowser(owner, key).euros().open(owner, key.publicKey())));
  expect(await Promise.all(people.map(({ key }) => units(key.publicKey())))).toEqual(Array(5).fill(2_500_000_000n));
  // Nobody had to try twice.
  expect((await h.db.query('select count(*)::int tries from stellar_payments.openings')).rows).toEqual([{ tries: 7 }]);
}, 120_000);

it('opens an account that already existed, also when the first euros get lost', async () => {
  const old = h.createBrowser(ana, Keypair.random());
  await fetch(`https://friendbot.stellar.org/?addr=${old.source}`);
  ledger.dropAt = 2; // The keys arrive, the euros don't.
  await old.euros().open(ana, old.source);
  expect(ledger.dropAt).toBe(0);
  await old.euros().open(ana, old.source);
  const account = await server.loadAccount(old.source);
  expect(account.balances.find(b => b.asset_type !== 'native')?.balance).toBe('250.0000000');
  expect(account.signers).toHaveLength(2);
  expect(account.thresholds).toMatchObject({ med_threshold: 2, high_threshold: 2 });
}, 120_000);

it('confirms 10 payments in a row, exact to the cent', async () => {
  for (let i = 1; i <= 10; i++) {
    const started = Date.now(), cents = 100 + i;
    const result = await pay((cents / 100).toFixed(2));
    expect(result).toMatchObject({ kind: 'arrived' });
    expected += BigInt(cents) * 100_000n;
    if (result.kind === 'arrived') console.log(`${i}/10 in ${((Date.now() - started) / 1000).toFixed(1)} s https://stellar.expert/explorer/testnet/tx/${result.hash}`);
  }
  expect(await units(other.source)).toBe(expected);
  expect(phone.records.size).toBe(0);
  expect((await server.loadAccount(phone.source)).balances.find(b => b.asset_type === 'native')?.balance).toBe('0.0000000');
}, 300_000);

it('is refused by the network with only the sender’s signature', async () => {
  const { sequence } = (await phone.euros().readAccount(phone.source))!;
  const tx = buildEuroPayment({ source: phone.source, destination: other.source, amount: '1', issuer: treasury.publicKey(), sequence, nowSeconds: Math.floor(Date.now() / 1000) });
  tx.sign(anaKey);
  const bumped = TransactionBuilder.buildFeeBumpTransaction(treasury, '1000', tx, Networks.TESTNET);
  bumped.sign(treasury);
  const refusal = await server.submitTransaction(bumped).then(() => null, error => error.response?.data?.extras?.result_codes);
  expect(refusal?.operations).toEqual(['op_bad_auth']);
  expect(await units(other.source)).toBe(expected);
}, 60_000);

it('finds a payment whose reply was lost, and pays back the other way', async () => {
  ledger.loseReply = true;
  const result = await pay('2');
  ledger.loseReply = false;
  expect(result).toMatchObject({ kind: 'arrived' });
  expected += 20_000_000n;
  expect(await pay('0.01', other, anaKey)).toMatchObject({ kind: 'arrived' });
  expected -= 100_000n;
  expect(await units(other.source)).toBe(expected);
}, 120_000);

it('blocks a new payment while a dropped one is open, then releases it when it expired', async () => {
  ledger.drop = true;
  expect(await pay('3')).toEqual({ kind: 'checking' });
  ledger.drop = false;
  expect(await pay('3')).toEqual({ kind: 'refused', reason: 'waiting' });
  let outcome = 'checking';
  for (let i = 0; i < 30 && outcome === 'checking'; i++) { // The time limit is 5 minutes, plus a margin.
    await new Promise(resolve => setTimeout(resolve, 20_000));
    outcome = (await phone.euros().check(ana, phone.source))?.outcome.kind ?? 'missing';
  }
  expect(outcome).toBe('not-sent');
  expect(await units(other.source)).toBe(expected);
  expect(await pay('3')).toMatchObject({ kind: 'arrived' });
}, 720_000);
