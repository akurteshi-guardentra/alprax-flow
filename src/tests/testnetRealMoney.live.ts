// @vitest-environment node
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { Asset, Horizon, Keypair, Networks, Operation, TransactionBuilder } from '@stellar/stellar-sdk';

// The whole real-money test on Stellar's TEST network, with free money: a made-up EURC,
// and a market for it. Run with: npm run test:testnet
vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));
import type { Network } from '@/services/real-money/network';
import { build } from '@/services/real-money/transaction';
import { ana, ben, createRealMoneyHarness } from './support/realMoneyHarness';

const horizon = 'https://horizon-testnet.stellar.org', server = new Horizon.Server(horizon);
const [issuer, trader, treasury, exchange] = [0, 1, 2, 3].map(() => Keypair.random());
const network: Network = { passphrase: Networks.TESTNET, horizon, code: 'EURC', issuer: issuer.publicKey() };
const euro = new Asset('EURC', issuer.publicKey());
const ledger = { drop: false, loseReply: false };
let h: Awaited<ReturnType<typeof createRealMoneyHarness>>, one: ReturnType<typeof h.browser>, two: ReturnType<typeof h.browser>;

const balance = async (id: string, native = false) => (await server.loadAccount(id)).balances.find(b => (b.asset_type === 'native') === native)?.balance;
const go = async (who: typeof one, owner: string, kind: Parameters<typeof one.app.send>[1], cents = 0) => {
  const { xlm } = kind === 'open' ? { xlm: '0.0000000' } : await who.app.quote(owner, kind, cents);
  return who.app.send(owner, kind, cents, { xlm, other: (await who.app.state(owner)).other });
};

beforeAll(async () => {
  for (const key of [issuer, trader, treasury, exchange]) await fetch(`https://friendbot.stellar.org/?addr=${key.publicKey()}`);
  const tx = new TransactionBuilder(await server.loadAccount(trader.publicKey()), { fee: '10000', networkPassphrase: Networks.TESTNET })
    .addOperation(Operation.changeTrust({ asset: euro }))
    .addOperation(Operation.payment({ source: issuer.publicKey(), destination: trader.publicKey(), asset: euro, amount: '10000' }))
    // 1 euro costs 4 XLM and brings 3.96 XLM.
    .addOperation(Operation.manageSellOffer({ selling: euro, buying: Asset.native(), amount: '1000', price: '4' }))
    .addOperation(Operation.manageBuyOffer({ buying: euro, selling: Asset.native(), buyAmount: '1000', price: '3.96' }))
    .setTimeout(120).build();
  tx.sign(trader, issuer);
  await server.submitTransaction(tx);
  h = await createRealMoneyHarness({ network, treasury, ledgerFetch: (async (url: string, init?: RequestInit) => {
    const submits = init?.method === 'POST';
    if (submits && ledger.drop) throw new TypeError('network');
    const response = await fetch(url, init);
    if (submits && ledger.loseReply) throw new TypeError('network');
    return response;
  }) as typeof fetch });
  await h.switchOn();
  await h.db.query(`update real_money_test.settings set return_address = $1, return_memo_type = 'id', return_memo = '12345'`, [exchange.publicKey()]);
  one = h.browser(ana); two = h.browser(ben);
}, 180_000);
afterAll(() => h?.close());

it('sets up both wallets without XLM, and with two keys', async () => {
  expect(await go(one, ana, 'open')).toMatchObject({ kind: 'done' });
  expect(await go(two, ben, 'open')).toMatchObject({ kind: 'done' });
  const account = await server.loadAccount((await one.app.state(ana)).wallet!);
  expect(account.signers.map(s => [s.key, s.weight]).sort()).toEqual([[account.id, 1], [treasury.publicKey(), 1]].sort());
  expect(account.thresholds).toEqual({ low_threshold: 2, med_threshold: 2, high_threshold: 2 });
  expect(await balance(account.id, true)).toBe('0.0000000');
}, 120_000);

it('buys euros, sends them both ways, and turns them back into XLM at the exchange', async () => {
  const [mine, other] = [(await one.app.state(ana)).wallet!, (await two.app.state(ben)).wallet!];
  expect(await go(one, ana, 'buy', 1000)).toMatchObject({ kind: 'done' });
  expect(await go(one, ana, 'pay', 500)).toMatchObject({ kind: 'done' });
  ledger.loseReply = true;
  expect(await go(one, ana, 'pay', 123)).toMatchObject({ kind: 'done' });
  ledger.loseReply = false;
  expect(await go(two, ben, 'pay', 1)).toMatchObject({ kind: 'done' });
  expect([await balance(mine), await balance(other)]).toEqual(['3.7800000', '6.2200000']);
  await expect(go(one, ana, 'pay', 400)).rejects.toMatchObject({ reason: 'too-little' });
  expect(await go(one, ana, 'back', 378)).toMatchObject({ kind: 'done' });
  expect(await go(two, ben, 'back', 622)).toMatchObject({ kind: 'done' });
  expect([await balance(mine), await balance(other)]).toEqual(['0.0000000', '0.0000000']);
  const before = Number(await balance(exchange.publicKey(), true));
  const last = await go(one, ana, 'finish');
  expect(last).toMatchObject({ kind: 'done' });
  expect(Number(await balance(exchange.publicKey(), true)) - before).toBeGreaterThan(9_900);
  // 2 wallets (4 XLM), its own minimum (1 XLM) and at most 1 XLM for fees stay behind.
  expect(Number(await balance(treasury.publicKey(), true))).toBeLessThanOrEqual(6);
  expect((await server.transactions().transaction((last as { hash: string }).hash).call()).memo).toBe('12345');
}, 300_000);

it('is refused by the network with only the person’s signature', async () => {
  const { wallet, other } = await two.app.state(ben), signer = Keypair.random();
  const account = await server.loadAccount(wallet!);
  const tx = build(network, { kind: 'pay', treasury: treasury.publicKey(), wallet: wallet!, to: other!, cents: 1, xlm: '0.0000000' }, account.sequence, Math.floor(Date.now() / 1000) + 100);
  tx.sign(signer);
  const paid = TransactionBuilder.buildFeeBumpTransaction(trader, '1000', tx, Networks.TESTNET);
  paid.sign(trader);
  await expect(server.submitTransaction(paid)).rejects.toBeTruthy();
}, 60_000);

it('gives up a payment that never reached the network, and only then takes a new one', async () => {
  await fetch(`https://friendbot.stellar.org/?addr=${Keypair.random().publicKey()}`); // Keeps the ledger moving.
  const fund = new TransactionBuilder(await server.loadAccount(trader.publicKey()), { fee: '10000', networkPassphrase: Networks.TESTNET })
    .addOperation(Operation.payment({ destination: treasury.publicKey(), asset: Asset.native(), amount: '100' })).setTimeout(60).build();
  fund.sign(trader); await server.submitTransaction(fund);
  expect(await go(one, ana, 'buy', 200)).toMatchObject({ kind: 'done' });
  ledger.drop = true;
  const { xlm } = await one.app.quote(ana, 'pay', 100), { other, wallet } = await one.app.state(ana);
  expect(await one.app.send(ana, 'pay', 100, { xlm, other })).toEqual({ kind: 'checking' });
  expect(await one.app.send(ana, 'pay', 100, { xlm, other })).toEqual({ kind: 'refused', reason: 'waiting' });
  // Even without this browser's memory the server knows.
  await expect(h.browser(ana).app.quote(ana, 'pay', 100)).rejects.toMatchObject({ reason: 'waiting' });
  let outcome = 'checking';
  for (let i = 0; i < 20 && outcome === 'checking'; i++) {
    await new Promise(done => setTimeout(done, 12_000));
    outcome = (await one.app.resume(ana))!.kind;
  }
  ledger.drop = false;
  expect(outcome).toBe('not-sent');
  expect(await balance(wallet!)).toBe('2.0000000');
  expect(await go(one, ana, 'pay', 100)).toMatchObject({ kind: 'done' });
}, 420_000);
