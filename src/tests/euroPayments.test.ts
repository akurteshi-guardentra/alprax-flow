// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Keypair, Operation, TransactionBuilder, Account, Networks } from '@stellar/stellar-sdk';

vi.mock('@/lib/stellar/config', () => ({ server: {}, networkPassphrase: 'Test SDF Network ; September 2015' }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));
vi.mock('@/utils/error-tracking', () => ({ captureError() {} }));
import { buildOpening, readOpening } from '@/services/stellar/euro-account';
import { buildEuroPayment } from '@/services/stellar/euro-payment';
import { createEuroLedger } from './support/euroLedger';
import { createPaymentHarness } from './support/paymentHarness';

const id = (n: number) => `${String(n).repeat(8)}-1111-4111-8111-111111111111`;
const [ana, ben, eva] = [1, 2, 3].map(id);
const noWait = async () => {};
const treasury = Keypair.random();
let ledger: ReturnType<typeof createEuroLedger>;
let h: Awaited<ReturnType<typeof createPaymentHarness>>;
let anaKey: Keypair, benKey: Keypair;
let phone: ReturnType<typeof h.createBrowser>;

const pay = (amount: string, from = phone, owner = ana, to = benKey.publicKey()) =>
  from.euros(noWait).pay({ ownerId: owner, source: from.source, destination: to, amount }, () => {});
const balances = () => [ledger.euros(anaKey.publicKey()), ledger.euros(benKey.publicKey())].map(Number);
const settings = (change: string) => h.db.exec(`update stellar_payments.settings set ${change}`);
const minutesLater = (minutes: number) => { const now = Date.now(); vi.spyOn(Date, 'now').mockImplementation(() => now + minutes * 60_000); };

beforeEach(async () => {
  ledger = createEuroLedger();
  h = await createPaymentHarness(ledger.fetcher, treasury);
  [anaKey, benKey] = [Keypair.random(), Keypair.random()];
  phone = h.createBrowser(ana, anaKey);
  await phone.euros(noWait).open(ana, phone.source);
  await h.createBrowser(ben, benKey).euros(noWait).open(ben, benKey.publicKey());
  await h.allow(ana);
});
afterEach(async () => { vi.restoreAllMocks(); await h.close(); });

it('opens accounts that hold euros and never need XLM', async () => {
  expect(balances()).toEqual([250, 250]);
  await phone.euros(noWait).open(ana, phone.source); // Again is harmless, and gives no more money.
  expect(balances()).toEqual([250, 250]);
  expect(await phone.euros().readAccount(phone.source)).toMatchObject({ euros: 2_500_000_000n });
  expect(await phone.euros().readAccount(Keypair.random().publicKey())).toBeNull();
});

it('opens an account when the answer is lost, and turns an older XLM account into one', async () => {
  const kim = h.createBrowser(id(4), Keypair.random());
  kim.network.loseReply = '/account/open';
  await expect(kim.euros(noWait).open(id(4), kim.source)).rejects.toThrow();
  kim.network.loseReply = null;
  await kim.euros(noWait).open(id(4), kim.source);
  expect(ledger.euros(kim.source)).toBe('250.0000000');

  const old = h.createBrowser(id(5), Keypair.random());
  await ledger.fetcher(`https://friendbot.stellar.org/?addr=${old.source}`);
  await old.euros(noWait).open(id(5), old.source);
  expect(ledger.euros(old.source)).toBe('250.0000000');
});

it('gives everyone an account when several people open one together', async () => {
  const people = [4, 5, 6].map(n => ({ owner: id(n), browser: h.createBrowser(id(n), Keypair.random()) }));
  await Promise.all(people.map(({ owner, browser }) => browser.euros(noWait).open(owner, browser.source)));
  expect(people.map(({ browser }) => ledger.euros(browser.source))).toEqual(Array(3).fill('250.0000000'));
});

it('hands out test money only a few times a day', async () => {
  const open = () => { const b = h.createBrowser(ana, Keypair.random()); return b.euros(noWait).open(ana, b.source); };
  for (let i = 0; i < 4; i++) await open();
  await expect(open()).rejects.toThrow('too-many-openings');
  // Tries for the same account have a limit of their own, far away.
  const again = async () => (await h.rpc('open_wallet', { p_owner: ben, p_network: Networks.TESTNET, p_source: benKey.publicKey() })).error;
  await h.db.query('insert into stellar_payments.openings (owner_id, source) select $1, $2 from generate_series(1, 98)', [ben, benKey.publicKey()]);
  expect(await again()).toBeNull();
  expect(await again()).toMatchObject({ details: 'too-many-openings' });
});

it('lets 40 people open an account at the same moment, each at the first try', async () => {
  const people = Array.from({ length: 40 }, (_, i) => ({ owner: `${String(i + 40).repeat(4)}-1111-4111-8111-111111111111`, key: Keypair.random() }));
  await Promise.all(people.map(({ owner, key }) => h.createBrowser(owner, key).euros(noWait).open(owner, key.publicKey())));
  expect(people.map(({ key }) => ledger.euros(key.publicKey()))).toEqual(Array(40).fill('250.0000000'));
  const { rows } = await h.db.query('select count(*)::int tries, count(distinct owner_id)::int people from stellar_payments.openings');
  expect(rows).toEqual([{ tries: 42, people: 42 }]);
  // Every helper is free again.
  expect((await h.db.query(`select 1 from stellar_payments.helpers where lent_until > now()`)).rows).toEqual([]);
});

it('never counts lost tries against a person', async () => {
  const kim = h.createBrowser(id(4), Keypair.random());
  ledger.control.submit = 'never-arrives';
  for (let i = 0; i < 2; i++) await expect(kim.euros(noWait).open(id(4), kim.source)).rejects.toThrow('Account not opened');
  ledger.control.submit = 'ok';
  await kim.euros(noWait).open(id(4), kim.source);
  expect(ledger.euros(kim.source)).toBe('250.0000000');
});

it('fills up an account that has little test money left, and only then', async () => {
  const top = (from = phone, owner = ana, source = from.source) => from.euros(noWait).topUp(owner, source);
  expect(await top()).toBe('enough');
  await pay('200');
  expect(await top()).toBe('enough'); // Exactly 50 left.
  await pay('0.01');
  expect(await Promise.all([top(), top(), top()])).toContain(null); // Tapped on three devices at once.
  expect(balances()).toEqual([250, 450.01]);
  expect(await top()).toBe('enough');
  await expect(top(phone, ana, benKey.publicKey())).rejects.toThrow(); // Not theirs.
});

it('fills up the accounts of 20 people at the same moment, each at the first try', async () => {
  const people = Array.from({ length: 20 }, (_, i) => ({ owner: `${String(i + 40).repeat(4)}-1111-4111-8111-111111111111`, key: Keypair.random() }));
  const all = <T,>(run: (owner: string, source: string, browser: ReturnType<typeof h.createBrowser>) => Promise<T>) =>
    Promise.all(people.map(({ owner, key }) => run(owner, key.publicKey(), h.createBrowser(owner, key))));
  await all((owner, source, browser) => browser.euros(noWait).open(owner, source));
  for (const { owner } of people) await h.allow(owner);
  for (const { key } of people) ledger.accounts.get(key.publicKey())!.lines.get(treasury.publicKey())!.balance = 10_000_000n;
  let arrivals = 0;
  ledger.control.before = () => { arrivals++; };
  expect(await all((owner, source, browser) => browser.euros(noWait).topUp(owner, source))).toEqual(Array(20).fill(null));
  expect(people.map(({ key }) => ledger.euros(key.publicKey()))).toEqual(Array(20).fill('250.0000000'));
  expect(arrivals).toBe(20);
});

it('fills up once when an answer is lost, and not while payments are stopped', async () => {
  const top = () => phone.euros(noWait).topUp(ana, phone.source);
  await pay('240');
  await settings('payments_open = false');
  expect(await top()).toBe('stopped');
  await settings('payments_open = true');
  ledger.control.submit = 'never-arrives';
  await expect(top()).rejects.toThrow('No test money');
  expect(balances()[0]).toBe(10);
  ledger.control.submit = 'lose-reply';
  expect(await top()).toBeNull();
  expect(balances()[0]).toBe(250);
});

it('opens the helpers again after the test network was wiped', async () => {
  ledger.accounts.clear();
  const kim = h.createBrowser(id(4), Keypair.random());
  await kim.euros(noWait).open(id(4), kim.source);
  expect(ledger.euros(kim.source)).toBe('250.0000000');
});

it('lends a helper to one person at a time, and waits while all are lent', async () => {
  const lend = async (owner: string) => ((await h.rpc('lend_helper', { p_owner: owner })).data as { number: number | null }[])[0].number;
  const first = await lend(id(4));
  expect(await lend(id(4))).toBe(first);
  expect(await lend(id(5))).not.toBe(first);
  await h.db.exec(`update stellar_payments.helpers set owner_id = '${id(6)}', lent_until = now() + interval '1 minute' where lent_until < now()`);
  expect(await lend(id(7))).toBeNull();
  const kim = h.createBrowser(id(7), Keypair.random());
  let waits = 0;
  await kim.euros(async () => { if (++waits === 2) await h.rpc('return_helper', { p_owner: id(5) }); }).open(id(7), kim.source);
  expect(waits).toBe(2);
  expect(ledger.euros(kim.source)).toBe('250.0000000');
});

it('keeps an account closed when a second key of its owner could outvote Alprax', async () => {
  const old = h.createBrowser(ana, Keypair.random());
  await ledger.fetcher(`https://friendbot.stellar.org/?addr=${old.source}`);
  const addKey = () => ledger.accounts.get(old.source)!.signers.set(Keypair.random().publicKey(), 1);
  // Added between the check and the opening: it never gets any euros to move.
  const line = () => ledger.accounts.get(old.source)!.lines.get(treasury.publicKey())!;
  let arrivals = 0;
  ledger.control.before = () => { if (arrivals++ === 0) addKey(); };
  await expect(old.euros(noWait).open(ana, old.source)).rejects.toThrow('unsupported');
  expect(arrivals).toBe(1);
  expect(line()).toEqual({ balance: 0n, authorized: false });
  await expect(old.euros(noWait).open(ana, old.source)).rejects.toThrow('unsupported');
  expect(await pay('1', old)).toEqual({ kind: 'refused', reason: 'not-open' });
});

it('sends the first euros once to an account from before, whatever gets lost on the way', async () => {
  const old = h.createBrowser(ana, Keypair.random());
  await ledger.fetcher(`https://friendbot.stellar.org/?addr=${old.source}`);
  let arrivals = 0;
  // The keys arrive, but the first euros don't. The next try sends them.
  ledger.control.before = () => { ledger.control.submit = 'ok'; if (++arrivals === 2) throw new TypeError('network'); };
  await Promise.all([old.euros(noWait).open(ana, old.source), old.euros(noWait).open(ana, old.source)]);
  expect(arrivals).toBeGreaterThan(2);
  expect(ledger.euros(old.source)).toBe('250.0000000');
  await old.euros(noWait).open(ana, old.source);
  expect(ledger.euros(old.source)).toBe('250.0000000');
  expect(ledger.accounts.get(old.source)!.signers.size).toBe(2);
});

it('signs an opening only if it is exactly the expected one', () => {
  const owner = anaKey.publicKey(), alprax = treasury.publicKey();
  const helper = Keypair.random().publicKey();
  const good = buildOpening({ alprax, helper, owner, exists: false, sequence: '10', maxTime: 2_000_000_000 });
  expect(readOpening(good.toXDR(), alprax, owner).source).toBe(helper);
  // Nothing may act on the helper's account by accident.
  expect(good.operations.every(op => op.source === alprax || op.source === owner)).toBe(true);
  // The owner's own account must not carry it: that would use up their number.
  const own = buildOpening({ alprax, helper: owner, owner, exists: false, sequence: '10', maxTime: 2_000_000_000 });
  expect(() => readOpening(own.toXDR(), alprax, owner)).toThrow();
  const other = Keypair.random().publicKey();
  expect(() => readOpening(good.toXDR(), other, owner)).toThrow();
  expect(() => readOpening(good.toXDR(), alprax, other)).toThrow();
  const theft = TransactionBuilder.cloneFrom(good, { fee: '1000', networkPassphrase: Networks.TESTNET })
    .addOperation(Operation.setOptions({ source: owner, signer: { ed25519PublicKey: other, weight: 2 } })).build();
  expect(() => readOpening(theft.toXDR(), alprax, owner)).toThrow();
});

it('pays exact cents, one payment after another, and Alprax pays the fee', async () => {
  for (const amount of ['12.50', '0.01', '100']) expect(await pay(amount)).toMatchObject({ kind: 'arrived' });
  expect(balances()).toEqual([137.49, 362.51]);
  expect(phone.records.size).toBe(0);
  const { rows } = await h.db.query('select asset, amount_stroops::text amount, state from stellar_payments.attempts order by created_at');
  expect(rows[0]).toEqual({ asset: `EUR:${treasury.publicKey()}`, amount: '125000000', state: 'confirmed' });
});

it('refuses with a reason and leaves nothing behind', async () => {
  const refused = (reason: string) => ({ kind: 'refused', reason });
  expect(await pay('250.01')).toEqual(refused('too-little'));
  expect(await pay('1', phone, ana, Keypair.random().publicKey())).toEqual(refused('cannot-receive'));
  expect(await pay('1', h.createBrowser(ben, benKey), ben, anaKey.publicKey())).toEqual(refused('identity'));
  const fresh = h.createBrowser(ana, Keypair.random());
  expect(await pay('1', fresh)).toEqual(refused('not-open'));
  await settings('payments_open = false');
  expect(await pay('1')).toEqual(refused('stopped'));
  expect(await h.as(ana, 'public.my_sending_block()')).toBe('stopped');
  await settings('payments_open = true');
  expect(phone.records.size).toBe(0);
  expect(balances()).toEqual([250, 250]);
  expect(await pay('250')).toMatchObject({ kind: 'arrived' });
});

it('holds the limits, also for payments at the same moment from two accounts', async () => {
  await settings('max_payment_cents = 5000, max_day_cents = 10000');
  expect(await pay('50.01')).toEqual({ kind: 'refused', reason: 'payment-limit' });
  expect(await pay('30')).toMatchObject({ kind: 'arrived' });
  expect(await phone.euros().limits(ana)).toEqual({ block: null, paymentCents: 5000, dayCents: 10000, leftCents: 7000 });
  const second = h.createBrowser(ana, Keypair.random());
  await second.euros(noWait).open(ana, second.source);
  const both = await Promise.all([pay('40', phone), pay('40', second)]);
  expect(both.map(result => (result.kind === 'refused' ? result.reason : result.kind)).sort()).toEqual(['arrived', 'day-limit']);
  expect(await pay('30')).toMatchObject({ kind: 'arrived' });
  expect(await pay('0.01')).toEqual({ kind: 'refused', reason: 'day-limit' });
  await h.db.exec(`alter table stellar_payments.attempts disable trigger preserve_attempt;
    update stellar_payments.attempts set created_at = created_at - interval '25 hours'`);
  expect((await phone.euros().limits(ana)).leftCents).toBe(10000);
});

it('finds a payment whose answers were lost, without paying twice', async () => {
  ledger.control.submit = 'lose-reply';
  expect(await pay('10')).toMatchObject({ kind: 'arrived' });
  ledger.control.submit = 'ok';
  phone.network.loseReply = '/pay';
  expect(await pay('10')).toMatchObject({ kind: 'arrived' });
  phone.network.loseReply = null;
  expect(balances()).toEqual([230, 270]);
});

it('does not pay again when the page was closed after sending', async () => {
  phone.network.loseReply = '/pay'; phone.network.hold = '/check';
  expect(await pay('10')).toEqual({ kind: 'checking' });
  phone.network.loseReply = phone.network.hold = null;
  expect(await pay('10')).toMatchObject({ kind: 'arrived' }); // The first one.
  expect(balances()).toEqual([240, 260]);
});

it('makes "not sent" final, even if the request still arrives later', async () => {
  phone.network.hold = '/pay';
  expect(await pay('10')).toEqual({ kind: 'not-sent' });
  phone.network.hold = null;
  const late = await phone.network.held[0]();
  expect(await late.json()).toEqual({ status: 'refused', reason: 'abandoned' });
  expect(balances()).toEqual([250, 250]);
  // The same order in the same second would be the same transaction, so this waits a moment.
  expect(await phone.euros().pay({ ownerId: ana, source: phone.source, destination: benKey.publicKey(), amount: '10' }, () => {})).toMatchObject({ kind: 'arrived' });
  expect(balances()).toEqual([240, 260]);
});

it('answers a repeated request with the same payment', async () => {
  phone.network.hold = '/pay';
  phone.network.loseReply = '/check';
  const paying = phone.euros(noWait).pay({ ownerId: ana, source: phone.source, destination: benKey.publicKey(), amount: '10' }, () => {});
  phone.network.loseReply = null;
  await paying;
  await h.db.exec('delete from stellar_payments.abandoned');
  const answers = [];
  for (let i = 0; i < 2; i++) answers.push(await (await phone.network.held[0]()).json());
  answers.push(...await Promise.all([0, 1].map(async () => (await phone.network.held[0]()).json())));
  expect(answers.map(answer => answer.status)).toEqual(Array(4).fill('confirmed'));
  expect(balances()).toEqual([240, 260]);
});

it('blocks a new payment while a dropped one is open, and frees the account when it ran out', async () => {
  ledger.control.submit = 'never-arrives';
  expect(await pay('10')).toEqual({ kind: 'checking' });
  ledger.control.submit = 'ok';
  expect(await pay('10')).toEqual({ kind: 'refused', reason: 'waiting' });
  expect(await pay('10', h.createBrowser(ana, anaKey))).toEqual({ kind: 'refused', reason: 'waiting' });
  await h.db.exec(`alter table stellar_payments.attempts disable trigger preserve_attempt;
    update stellar_payments.attempts set max_time = max_time - 100000`);
  minutesLater(7);
  expect(await pay('10', h.createBrowser(ana, anaKey))).toMatchObject({ kind: 'arrived' });
  expect(balances()).toEqual([240, 260]);
}, 30_000);

it('sends once when two tabs confirm together', async () => {
  const results = await Promise.allSettled([pay('10'), pay('10')]);
  expect(results.length).toBe(2);
  expect(balances()[1]).toBe(260);
});

it('lets nobody pay with only their own signature, or from someone else’s account', async () => {
  const sequence = String(ledger.accounts.get(phone.source)!.sequence);
  const tx = buildEuroPayment({ source: phone.source, destination: benKey.publicKey(), amount: '10', issuer: treasury.publicKey(), sequence, nowSeconds: Math.floor(Date.now() / 1000) });
  tx.sign(anaKey);
  expect(ledger.apply(tx.toXDR())).toBe(false);
  const call = async (owner: string, path: string, body: object) => {
    const response = await h.server(new Request(h.base + path, { method: 'POST', body: JSON.stringify(body),
      headers: { Authorization: `Bearer token-${owner}`, 'Content-Type': 'application/json' } }));
    return [response.status, (await response.json()).status];
  };
  const order = { source: phone.source, destination: benKey.publicKey(), amount: '10', envelope: tx.toXDR() };
  await h.allow(ben);
  expect(await call(ben, '/pay', order)).toEqual([503, 'unresolved']);
  expect(await call(ana, '/pay', { ...order, amount: '1' })).toEqual([503, 'unresolved']);
  expect(await call(ana, '/pay', { ...order, extra: 'x' })).toEqual([400, undefined]);
  expect(await call(ben, '/check', { source: phone.source, hash: 'a'.repeat(64) })).toEqual([200, 'unresolved']);
  // Someone who knows only the address can't claim the account.
  const opening = buildOpening({ alprax: treasury.publicKey(), helper: Keypair.random().publicKey(), owner: phone.source, exists: true, sequence: '1', maxTime: 2_000_000_000 });
  opening.sign(benKey);
  expect(await call(ben, '/account/open', { source: phone.source, envelope: opening.toXDR() })).toEqual([503, 'unresolved']);
  expect(balances()).toEqual([250, 250]);
  // A payment to the treasury, or in money that isn't ours, is never signed.
  const foreign = new TransactionBuilder(new Account(phone.source, sequence), { fee: '100', networkPassphrase: Networks.TESTNET })
    .addOperation(Operation.setOptions({ masterWeight: 3 })).setTimeout(300).build();
  foreign.sign(anaKey);
  expect(await call(ana, '/pay', { ...order, envelope: foreign.toXDR() })).toEqual([503, 'unresolved']);
});

it('lets only reviewers with a code stop payments, and keeps every change', async () => {
  const change = (owner: string, aal?: string) => h.as(owner, "public.change_payment_controls(false, 40000, 90000, 'Test of the stop')", [], aal);
  await expect(change(eva)).rejects.toThrow('Not a reviewer');
  await h.db.query('insert into auth.users(id, email) values ($1, $2)', [eva, 'eva@example.com']);
  await h.db.query('insert into stellar_payments.reviewers values ($1)', [eva]);
  await expect(change(eva, 'aal1')).rejects.toThrow('Not a reviewer');
  await change(eva);
  expect(await pay('1')).toEqual({ kind: 'refused', reason: 'stopped' });
  expect(await h.as(eva, 'public.payment_controls()')).toMatchObject({ open: false, payment_cents: 40000, day_cents: 90000,
    changes: [{ by: 'eva@example.com', note: 'Test of the stop', open: false }] });
  await expect(h.db.exec('delete from stellar_payments.settings_changes')).rejects.toThrow('retained');
  for (const role of ['anon', 'authenticated', 'service_role']) {
    await h.db.exec(`set role ${role}`);
    try {
      for (const table of ['settings', 'settings_changes', 'openings', 'abandoned'])
        await expect(h.db.query(`select * from stellar_payments.${table}`)).rejects.toThrow(/permission denied/);
      if (role !== 'service_role') for (const f of ['open_wallet', 'abandon_attempt', 'payment_limits']) {
        const { rows } = await h.db.query<{ ok: boolean }>('select has_function_privilege(current_user, oid, \'execute\') ok from pg_proc where proname = $1', [`stellar_${f}`]);
        expect(rows).toEqual([{ ok: false }]);
      }
    } finally { await h.db.exec('reset role'); }
  }
});
