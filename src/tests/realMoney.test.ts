// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Asset, Keypair, Networks, Operation, Transaction, TransactionBuilder } from '@stellar/stellar-sdk';

vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));
import { REAL } from '@/services/real-money/network';
import { readRealMoneyKey } from '@/services/real-money/config';
import { build, read, type Kind, type Plan } from '@/services/real-money/transaction';
import { createLocks, seal, unseal } from '@/services/real-money/locks';
import { createOfflineLedger } from './support/offlineLedger';
import { ana, ben, createRealMoneyHarness, stranger } from './support/realMoneyHarness';

const treasury = Keypair.random(), exchange = Keypair.random().publicKey();
let ledger: ReturnType<typeof createOfflineLedger>, h: Awaited<ReturnType<typeof createRealMoneyHarness>>;
let one: ReturnType<typeof h.browser>, two: ReturnType<typeof h.browser>;
const go = async (who: typeof one, owner: string, kind: Kind, cents = 0) => {
  const xlm = kind === 'open' ? '0.0000000' : (await who.app.quote(owner, kind, cents)).xlm;
  return who.app.send(owner, kind, cents, { xlm, other: (await who.app.state(owner)).other });
};
const euros = (id: string | null) => ledger.accounts.get(id!)!.euros;
const post = async (owner: string, path: string, body: object = {}) => (await h.post(owner, path, body)).json();
const counts = async () => (await h.db.query<{ n: number }>('select count(*)::int n from real_money_test.payments')).rows[0].n;

beforeEach(async () => {
  ledger = createOfflineLedger(REAL, Math.floor(Date.now() / 1000));
  ledger.fund(treasury.publicKey(), 200n);
  h = await createRealMoneyHarness({ network: REAL, treasury, ledgerFetch: ledger.fetcher, nowSeconds: () => ledger.now, wait: async () => {} });
  one = h.browser(ana); two = h.browser(ben);
});
afterEach(() => h.close());
const ready = async (cents = 2000) => {
  await h.switchOn();
  expect(await go(one, ana, 'open')).toMatchObject({ kind: 'done' });
  expect(await go(two, ben, 'open')).toMatchObject({ kind: 'done' });
  if (cents) expect(await go(one, ana, 'buy', cents)).toMatchObject({ kind: 'done' });
  return one.app.state(ana);
};

it('is real money: the public network and Circle’s euros', () => {
  expect(REAL).toEqual({ passphrase: Networks.PUBLIC, horizon: 'https://horizon.stellar.org', code: 'EURC', issuer: 'GDHU6WRG4IEQXM5NZ4BMPKOXHW76MZM4Y2IEMFDVXBSDP6SJY4ITNPP2' });
});

it('is off in the repository, in the database and in every other build', async () => {
  expect((await import('../../supabase/real-money-test/switch.json')).default).toEqual({ state: 'off', treasuryKey: null });
  expect(readRealMoneyKey({})).toBeNull();
  expect(readRealMoneyKey({ VITE_REAL_MONEY_TEST_KEY: 'null' })).toBeNull();
  await h.db.exec(`insert into real_money_test.people (slot, owner) values (1, '${ana}')`);
  expect(await post(ana, '/unlock')).toEqual({ status: 'refused', reason: 'closed' });
  expect(await go(one, ana, 'open')).toEqual({ kind: 'refused', reason: 'closed' });
  expect([ledger.submitted.length, await counts()]).toEqual([0, 0]);
});

it('lets in only the two accounts, and never a third', async () => {
  await h.switchOn();
  for (const path of ['/state', '/unlock', '/prepare', '/send', '/wallet']) {
    expect(await post(stranger, path, { kind: 'buy', cents: 100, xlm: '5.0000000', envelope: 'x', wallet: exchange, secret: 'A'.repeat(80) })).toEqual({ status: 'refused', reason: 'not-yours' });
  }
  expect((await h.post(ana, '/state', {}, { Authorization: 'Bearer ' })).status).toBe(401);
  expect((await h.post(ana, '/state', {}, { Origin: 'https://elsewhere.example' })).status).toBe(403);
  h.factors.push({ status: 'verified' }); // Signed in without the code from the authenticator app.
  expect((await h.post(ana, '/state')).status).toBe(401);
  for (const slot of [2, 3]) await expect(h.db.query('insert into real_money_test.people (slot, owner) values ($1, $2)', [slot, stranger])).rejects.toThrow();
});

it('opens, buys, pays both ways, sells and sends the rest to the exchange', async () => {
  const { wallet, other } = await ready(1000);
  expect(await go(one, ana, 'pay', 500)).toMatchObject({ kind: 'done' });
  expect(await go(two, ben, 'pay', 1)).toMatchObject({ kind: 'done' });
  expect([euros(wallet), euros(other)]).toEqual([50_100_000n, 49_900_000n]);
  expect(await go(one, ana, 'back', 501)).toMatchObject({ kind: 'done' });
  await expect(go(one, ana, 'finish')).rejects.toMatchObject({ reason: 'no-return-address' });
  await h.db.query(`update real_money_test.settings set return_address = $1, return_memo_type = 'id', return_memo = '77'`, [exchange]);
  expect(await go(one, ana, 'finish')).toMatchObject({ kind: 'done' });
  const last = ledger.submitted.at(-1)!;
  expect(last.operations).toMatchObject([{ type: 'payment', destination: exchange }]);
  expect(String(last.memo.value)).toBe('77');
  expect((await two.app.state(ben)).payments.map(p => [p.kind, p.out])).toEqual([['pay', true], ['pay', false], ['open', false]]);
});

it('holds the limits, also when two payments come at the same moment', async () => {
  const { other } = await ready(2000);
  await expect(go(one, ana, 'buy', 1)).resolves.toEqual({ kind: 'refused', reason: 'buy-limit' });
  expect(await go(two, ben, 'buy', 1)).toEqual({ kind: 'refused', reason: 'buy-limit' });
  expect(await go(one, ana, 'pay', 501)).toEqual({ kind: 'refused', reason: 'payment-limit' });
  // Two different transactions with the same number: only one may go through.
  const { wallet } = await one.app.state(ana), mine = Keypair.fromSecret(await secretOf(ana));
  const both = await Promise.all([100, 101].map(seconds => {
    const tx = build(REAL, { kind: 'pay', treasury: treasury.publicKey(), wallet: wallet!, to: other!, cents: 500, xlm: '0.0000000' }, String(ledger.accounts.get(wallet!)!.sequence), ledger.now + seconds);
    tx.sign(mine);
    return post(ana, '/send', { kind: 'pay', cents: 500, xlm: '0.0000000', envelope: tx.toXDR() });
  }));
  expect(both.map(answer => answer.status).sort()).toEqual(['confirmed', 'refused']);
  expect(euros(other)).toBe(50_000_000n);
  expect(await go(two, ben, 'pay', 500)).toMatchObject({ kind: 'done' });
  for (let i = 0; i < 3; i++) expect(await go(one, ana, 'pay', 500)).toMatchObject({ kind: 'done' });
  expect(await go(one, ana, 'pay', 1)).toEqual({ kind: 'refused', reason: 'day-limit' });
  for (const setting of ['max_payment_cents = 501', 'max_day_cents = 2001', 'max_bought_cents = 2001', 'max_payments_a_day = 51'])
    await expect(h.db.exec(`update real_money_test.settings set ${setting}`)).rejects.toThrow(/check constraint/);
});

it('stops everything at once', async () => {
  await ready(1000);
  const { envelope, xlm } = await post(ana, '/prepare', { kind: 'buy', cents: 100 });
  await h.db.exec('update real_money_test.settings set open = false');
  const sent = ledger.submitted.length;
  expect(await post(ana, '/send', { kind: 'buy', cents: 100, xlm, envelope })).toEqual({ status: 'refused', reason: 'closed' });
  for (const kind of ['buy', 'pay', 'back'] as const) await expect(go(one, ana, kind, 100)).rejects.toMatchObject({ reason: 'closed' });
  expect(ledger.submitted).toHaveLength(sent);
});

it('signs nothing but the five plain transactions', async () => {
  const { wallet, other } = await ready(1000);
  const mine = Keypair.fromSecret(await secretOf(ana)), maxTime = ledger.now + 100, sent = ledger.submitted.length;
  const plan: Plan = { kind: 'pay', treasury: treasury.publicKey(), wallet: wallet!, to: other!, cents: 100, xlm: '0.0000000' };
  const sequence = String(ledger.accounts.get(wallet!)!.sequence), own = String(ledger.accounts.get(treasury.publicKey())!.sequence);
  const signed = (tx: Transaction) => { tx.sign(mine); return tx.toXDR(); };
  const send = (kind: Kind, cents: number, envelope: string, xlm = '0.0000000') => h.post(ana, '/send', { kind, cents, xlm, envelope });
  const refused = async (response: Response) => { expect([200, 503]).toContain(response.status); expect(['refused', 'unknown']).toContain((await response.json()).status); };
  // To someone else, a different amount, signed by nobody, by another key, twice, or for too long.
  await refused(await send('pay', 100, signed(build(REAL, { ...plan, to: exchange }, sequence, maxTime))));
  await refused(await send('pay', 100, signed(build(REAL, { ...plan, cents: 200 }, sequence, maxTime))));
  await refused(await send('pay', 100, build(REAL, plan, sequence, maxTime).toXDR()));
  const foreign = build(REAL, plan, sequence, maxTime); foreign.sign(Keypair.random());
  await refused(await send('pay', 100, foreign.toXDR()));
  const twice = build(REAL, plan, sequence, maxTime); twice.sign(mine, mine);
  await refused(await send('pay', 100, twice.toXDR()));
  await refused(await send('pay', 100, signed(build(REAL, plan, sequence, ledger.now + 3600))));
  // An extra step, or Alprax's own XLM to the person.
  const extra = TransactionBuilder.cloneFrom(build(REAL, plan, sequence, maxTime)).addOperation(Operation.payment({ source: treasury.publicKey(), destination: wallet!, asset: Asset.native(), amount: '50' })).build();
  await refused(await send('pay', 100, signed(extra)));
  // Buying at a price the browser made up, and sending the rest to an address the browser chose.
  await refused(await send('buy', 100, build(REAL, { ...plan, kind: 'buy', xlm: '90.0000000' }, own, maxTime).toXDR(), '90.0000000'));
  await refused(await send('finish', 0, build(REAL, { ...plan, kind: 'finish', to: exchange, cents: 0, xlm: '10.0000000' }, own, maxTime).toXDR(), '10.0000000'));
  for (const body of [{ kind: 'pay', cents: 1.5 }, { kind: 'pay', cents: -5 }, { kind: 'pay', cents: 0 }, { kind: 'merge', cents: 0 }, { kind: 'open', cents: 5 }])
    expect(await post(ana, '/prepare', body)).toMatchObject({ status: 'refused' });
  expect(ledger.submitted).toHaveLength(sent);
  expect(euros(wallet)).toBe(100_000_000n);
});

it('has the same rules in the database, should the server ever be wrong', async () => {
  const { wallet, other } = await ready(1000);
  const reserve = (owner: string, kind: string, source: string, destination: string, cents: number) => h.rpc('real_money_reserve', { p_owner: owner, p_kind: kind, p_treasury: treasury.publicKey(),
    p_source: source, p_destination: destination, p_hash: 'ab'.repeat(32), p_cents: cents, p_xlm: '0.0000000', p_envelope: 'x', p_sequence: 1, p_max_time: 1 });
  for (const [kind, source, destination] of [['pay', wallet!, exchange], ['pay', other!, wallet!], ['pay', treasury.publicKey(), wallet!], ['buy', treasury.publicKey(), other!], ['back', wallet!, exchange], ['finish', treasury.publicKey(), exchange], ['open', treasury.publicKey(), wallet!]])
    expect(await reserve(ana, kind, source, destination, kind === 'open' || kind === 'finish' ? 0 : 100)).toMatchObject({ error: { code: 'AX001', details: 'not-allowed' } });
  expect(await reserve(stranger, 'pay', wallet!, other!, 100)).toMatchObject({ error: { details: 'not-yours' } });
  for (const change of ['delete from real_money_test.payments', "update real_money_test.payments set cents = 1 where kind = 'buy'", 'delete from real_money_test.people', `update real_money_test.people set secret = repeat('A', 80)`, 'delete from auth.users'])
    await expect(h.db.exec(change)).rejects.toThrow();
  for (const role of ['anon', 'authenticated']) {
    await h.db.exec(`set role ${role}`);
    await expect(h.db.query(`select public.real_money_person('${ana}')`)).rejects.toThrow(/permission denied/);
    await expect(h.db.query('select * from real_money_test.people')).rejects.toThrow(/permission denied/);
    await h.db.exec('reset role');
  }
});

it('pays once when the answer is lost, and says so when asked again', async () => {
  const { other } = await ready(1000);
  one.line.loseReply = '/send';
  expect(await go(one, ana, 'pay', 300)).toEqual({ kind: 'checking' });
  expect(await one.app.send(ana, 'pay', 300, { xlm: '0.0000000', other })).toEqual({ kind: 'refused', reason: 'waiting' });
  one.line.loseReply = '';
  expect(await one.app.resume(ana)).toMatchObject({ kind: 'done' });
  expect(await one.app.resume(ana)).toBeNull();
  expect(euros(other)).toBe(30_000_000n);
});

it('gives up a payment only when it can never go through any more', async () => {
  const { wallet, other } = await ready(1000);
  one.line.drop = '/send'; // Never reached the server.
  expect(await go(one, ana, 'pay', 100)).toEqual({ kind: 'checking' });
  one.line.drop = '';
  ledger.now += 121;
  expect(await one.app.resume(ana)).toEqual({ kind: 'not-sent' });
  ledger.dropSubmit = true; // Saved, but never reached the ledger.
  expect(await go(one, ana, 'pay', 100)).toEqual({ kind: 'checking' });
  await expect(h.browser(ana).app.quote(ana, 'pay', 100)).rejects.toMatchObject({ reason: 'waiting' });
  ledger.now += 150;
  expect(await one.app.resume(ana)).toEqual({ kind: 'checking' });
  ledger.dropSubmit = false;
  ledger.now += 40;
  // The database keeps its own clock and refuses to give up early.
  expect(await one.app.resume(ana)).toEqual({ kind: 'checking' });
  await h.db.exec(`alter table real_money_test.payments disable trigger keep_payment; update real_money_test.payments set max_time = 1700000000 where state = 'reserved'; alter table real_money_test.payments enable trigger keep_payment;`);
  expect(await one.app.resume(ana)).toEqual({ kind: 'not-sent' });
  expect([euros(wallet), euros(other)]).toEqual([100_000_000n, 0n]);
  expect(await go(one, ana, 'pay', 100)).toMatchObject({ kind: 'done' });
});

it('refuses a bad market, and a price that moved', async () => {
  await ready(1000);
  const { xlm } = await one.app.quote(ana, 'buy', 100);
  ledger.ask = 420n; ledger.bid = 415n;
  expect(await one.app.send(ana, 'buy', 100, { xlm, other: null })).toEqual({ kind: 'refused', reason: 'retry' });
  ledger.bid = 300n;
  await expect(one.app.quote(ana, 'buy', 100)).rejects.toMatchObject({ reason: 'no-fair-price' });
  await expect(one.app.quote(ana, 'back', 100)).rejects.toMatchObject({ reason: 'no-fair-price' });
});

it('signs nothing in the browser that the person did not agree to', async () => {
  const { wallet } = await ready(1000);
  const sequence = String(ledger.accounts.get(wallet!)!.sequence), sent = ledger.submitted.length;
  one.line.tamper = (path, body) => {
    if (path === '/prepare') body.envelope = build(REAL, { kind: 'pay', treasury: treasury.publicKey(), wallet: wallet!, to: exchange, cents: 100, xlm: '0.0000000' }, sequence, ledger.now + 100).toXDR();
  };
  expect(await go(one, ana, 'pay', 100)).toEqual({ kind: 'not-sent' });
  const { other } = await two.app.state(ben);
  one.line.tamper = (path, body) => { if (path === '/state') body.other = exchange; };
  expect(await one.app.send(ana, 'pay', 100, { xlm: '0.0000000', other })).toEqual({ kind: 'refused', reason: 'retry' });
  one.line.tamper = (path, body) => { if (path === '/state') body.treasury = exchange; };
  await expect(one.app.state(ana)).rejects.toThrow('Unexpected Alprax account');
  expect([ledger.submitted.length, one.records.size]).toEqual([sent, 0]);
});

it('keeps wallet keys locked, each for its own person', async () => {
  await ready(0);
  const { rows } = await h.db.query<{ owner: string; locked_key: string; lock_version: number; secret: string }>('select * from real_money_test.people order by slot');
  expect(rows.every(row => !/S[A-Z2-7]{55}/.test(JSON.stringify(row)))).toBe(true);
  const locks = createLocks({ 1: 'w'.repeat(44) });
  await expect(locks.open(rows[0].locked_key, 1, ben)).rejects.toThrow();
  await expect(createLocks({ 1: 'v'.repeat(44) }).open(rows[0].locked_key, 1, ana)).rejects.toThrow();
  await expect(locks.open(rows[0].locked_key, 2, ana)).rejects.toThrow('Server key unavailable');
  expect((await locks.open(rows[0].locked_key, 1, ana)).length).toBe(32);
  // A second device gets the same wallet, not a new one.
  const again = h.browser(ana);
  expect((await again.app.state(ana)).wallet).toBe((await one.app.state(ana)).wallet);
  expect(await go(again, ana, 'pay', 1).catch(error => error.reason)).toBe('too-little');
});

it('needs XLM in Alprax’s account first, and says so', async () => {
  await h.switchOn();
  ledger.fund(treasury.publicKey(), 3n);
  expect(await go(one, ana, 'open')).toEqual({ kind: 'refused', reason: 'needs-xlm' });
  expect(await counts()).toBe(0);
  // The wallet made on the way is kept and used next time.
  ledger.fund(treasury.publicKey(), 50n);
  const { wallet } = await one.app.state(ana);
  expect(await go(one, ana, 'open')).toMatchObject({ kind: 'done' });
  expect((await one.app.state(ana)).wallet).toBe(wallet);
  await expect(go(one, ana, 'buy', 2000)).rejects.toMatchObject({ reason: 'needs-xlm' });
});

it('reads back exactly what it builds', () => {
  const plan: Plan = { kind: 'pay', treasury: treasury.publicKey(), wallet: exchange, to: Keypair.random().publicKey(), cents: 1234, xlm: '0.0000000' };
  const tx = build(REAL, plan, '5', 2_000_000_000);
  expect(tx.operations).toMatchObject([{ type: 'payment', amount: '12.3400000' }]);
  expect(read(REAL, tx.toXDR(), plan).sequence).toBe('6');
  // A signature for one network means nothing on the other.
  expect(tx.hash()).not.toEqual(build({ ...REAL, passphrase: Networks.TESTNET }, plan, '5', 2_000_000_000).hash());
});

/** Opens a wallet the way only its owner's browser can. */
async function secretOf(owner: string): Promise<string> {
  const { key, wallet, secret } = await post(owner, '/unlock');
  const locked = await crypto.subtle.importKey('raw', Uint8Array.from(atob(key), letter => letter.charCodeAt(0)), 'AES-GCM', false, ['encrypt', 'decrypt']);
  await seal(locked, new Uint8Array(1), owner);
  return new TextDecoder().decode(await unseal(locked, secret, `${owner}:${wallet}`));
}
