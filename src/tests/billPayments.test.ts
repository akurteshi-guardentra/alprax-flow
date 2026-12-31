// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Keypair } from '@stellar/stellar-sdk';

vi.mock('@/lib/stellar/config', () => ({ server: {}, networkPassphrase: 'Test SDF Network ; September 2015' }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));
vi.mock('@/utils/error-tracking', () => ({ captureError() {} }));
import { createEuroLedger } from './support/euroLedger';
import { createPaymentHarness } from './support/paymentHarness';

const id = (n: number) => `${String(n).repeat(8)}-1111-4111-8111-111111111111`;
const [ana, ben, eva] = [1, 2, 3].map(id);
const noWait = async () => {};
const treasury = Keypair.random();
const POWER = 'xk-test-electricity';
let ledger: ReturnType<typeof createEuroLedger>;
let h: Awaited<ReturnType<typeof createPaymentHarness>>;
let phone: ReturnType<typeof h.createBrowser>, key: Keypair;

type Bills = { countries: { code: string; home: boolean; shown: boolean; ask: boolean }[]; companies: { id: string }[];
  saved: { id: string; name: string; done: boolean }[]; payments: Record<string, unknown>[] };
const mine = (who = ana) => h.as(who, 'public.my_bills()') as Promise<Bills>;
const find = async (code: string, who = ana, from = phone, company = POWER) => from.euros(noWait).lookUpBill(who, company, code);
const found = async (code: string) => {
  const answer = await find(code);
  if (answer.kind !== 'found') throw new Error(answer.reason);
  return answer.bill;
};
const pay = (bill: { id: string; cents: number }, from = phone, owner = ana, cents = bill.cents) => from.euros(noWait).pay(
  { ownerId: owner, source: from.source, destination: treasury.publicKey(), amount: (cents / 100).toFixed(2), bill: bill.id }, () => {});
const advance = (bill: { id: string }) => phone.euros(noWait).advanceBill(ana, bill.id);
const euros = (from = phone) => Number(ledger.euros(from.source));
const notices = async (who = ana) => ((await h.as(who, 'public.my_notices()')) as { notices: { kind: string; person: string | null }[] }).notices.map(n => [n.kind, n.person]);
const minutesLater = (minutes: number) => { const now = Date.now(); vi.spyOn(Date, 'now').mockImplementation(() => now + minutes * 60_000); };
const open = async (owner: string) => {
  const browser = h.createBrowser(owner, key = Keypair.random());
  await browser.euros(noWait).open(owner, browser.source);
  await h.allow(owner);
  return browser;
};

beforeEach(async () => {
  ledger = createEuroLedger();
  h = await createPaymentHarness(ledger.fetcher, treasury);
  for (const [who, name, country] of [[ana, 'Ana Berisha', 'XK'], [ben, 'Ben Huber', 'Austria'], [eva, 'Eva Krasniqi', 'Kosovo']]) {
    await h.db.query('insert into auth.users(id) values ($1)', [who]);
    await h.db.query('insert into public.profiles values ($1,$2,$3)', [who, name, country]);
  }
  phone = await open(ana);
});
afterEach(async () => { vi.restoreAllMocks(); await h.close(); });

it('pays a bill once, tells about it, and keeps the customer code off the ledger', async () => {
  const bill = await found('dpr 12-345');
  expect(bill).toMatchObject({ code: 'DPR12345', company: POWER });
  const outcome = await pay(bill);
  expect(outcome.kind).toBe('arrived');
  expect(euros()).toBeCloseTo(250 - bill.cents / 100);
  expect((await mine()).payments).toMatchObject([{ id: bill.id, state: 'confirmed', cents: bill.cents, receipt: `TEST-${bill.id.slice(0, 8).toUpperCase()}`, refund_hash: null }]);
  // One notice, and not "your money arrived" as for a person.
  expect(await notices()).toEqual([['bill_paid', null]]);
  const envelopes = JSON.stringify([...ledger.applied.values()].map(tx => Buffer.from(tx.envelope, 'base64').toString('latin1')));
  expect(envelopes).not.toContain('12345');
  // Neither this bill nor the same one looked up again can be paid twice, by anyone.
  expect(await pay(bill)).toEqual({ kind: 'refused', reason: 'already-paid' });
  expect(await find('DPR12345')).toEqual({ kind: 'refused', reason: 'already-paid' });
  expect(await find('DPR12345', eva, await open(eva))).toEqual({ kind: 'refused', reason: 'already-paid' });
});

it('shows bills only where someone lives or has family, and only in countries that are open', async () => {
  expect((await mine()).companies).toHaveLength(4);
  expect((await mine(eva)).countries).toEqual([{ code: 'XK', home: true, shown: true, ask: false }]);
  const abroad = await open(ben);
  expect(await mine(ben)).toEqual({ countries: [{ code: 'XK', home: false, shown: false, ask: false }], companies: [], saved: [], payments: [] });
  expect(await find('12345', ben, abroad)).toEqual({ kind: 'refused', reason: 'not-here' });
  await h.as(ben, `public.set_bill_country('XK', true)`);
  expect((await mine(ben)).companies).toHaveLength(4);
  const answer = await find('12345', ben, abroad);
  // Switched off again between the look-up and the payment.
  await h.db.exec(`update bills.countries set open = false`);
  expect(await pay((answer as { bill: { id: string; cents: number } }).bill, abroad, ben)).toEqual({ kind: 'refused', reason: 'not-here' });
  expect(await mine()).toMatchObject({ countries: [], companies: [] });
  await expect(h.as(ben, `public.set_bill_country('AL', true)`)).rejects.toThrow('Invalid country');
});

it('asks about a family country after two payments there, and never again after a no', async () => {
  const abroad = await open(ben);
  const send = (cents: string) => abroad.euros(noWait).pay({ ownerId: ben, source: abroad.source, destination: phone.source, amount: cents }, () => {});
  const asks = async () => (await mine(ben)).countries[0].ask;
  await send('1');
  expect(await asks()).toBe(false);
  await send('2');
  expect(await asks()).toBe(true);
  await h.as(ben, `public.set_bill_country('XK', false)`);
  expect(await asks()).toBe(false);
});

it('tells why there is nothing to pay', async () => {
  for (const [code, reason] of [['12300', 'unknown'], ['12311', 'nothing-due'], ['12', 'unknown'], ['<script>', 'unknown'], ['7012345', 'unknown'], ['DPR9012345', 'unknown']]) {
    expect(await find(code)).toEqual({ kind: 'refused', reason });
  }
  expect(await find('12345', ana, phone, 'al-power')).toEqual({ kind: 'refused', reason: 'not-here' });
  expect(new Date((await found('12322')).due).getTime()).toBeLessThan(Date.now());
});

it('limits look-ups, because each shows a name', async () => {
  await h.db.query('insert into bills.look_ups(owner) select $1 from generate_series(1, 29)', [ana]);
  await found('12345');
  expect(await find('12346')).toEqual({ kind: 'refused', reason: 'too-many' });
});

it('gives the money back once when the company refuses it', async () => {
  const bill = await found('12333');
  expect((await pay(bill)).kind).toBe('arrived');
  expect(euros()).toBe(250);
  const [payment] = (await mine()).payments;
  expect(payment).toMatchObject({ state: 'returned' });
  expect(ledger.applied.has(String(payment.refund_hash))).toBe(true);
  expect(await notices()).toEqual([['bill_returned', null]]);
  expect(await Promise.all([advance(bill), advance(bill)])).toEqual(['returned', 'returned']);
  expect(euros()).toBe(250);
});

it('gives it back once, whatever gets lost on the way', async () => {
  const bill = await found('12333');
  // The payment arrives, but the ledger can't be reached for the refund.
  let arrivals = 0;
  ledger.control.before = () => { if (++arrivals > 1) throw new TypeError('network'); };
  expect((await pay(bill)).kind).toBe('arrived');
  expect((await mine()).payments[0].state).toBe('refused');
  expect(euros()).toBeLessThan(250);
  // Now it arrives, but the answer is lost, with several requests at once.
  ledger.control.before = null; ledger.control.submit = 'lose-reply';
  await Promise.all([advance(bill), advance(bill), advance(bill)]);
  ledger.control.submit = 'ok';
  expect(await advance(bill)).toBe('returned');
  expect(euros()).toBe(250);
});

it('makes a new refund only after the first one can no longer arrive', async () => {
  const bill = await found('12333');
  let arrivals = 0;
  ledger.control.before = () => { if (++arrivals > 1) throw new TypeError('network'); };
  await pay(bill);
  const hash = async () => (await h.db.query<{ refund_hash: string }>('select refund_hash from bills.payments')).rows[0].refund_hash;
  const first = await hash();
  expect(first).toBeTruthy();
  // Another payment of Alprax's own uses up the number, so this refund can't go through.
  ledger.control.before = null;
  ledger.accounts.get(treasury.publicKey())!.sequence++;
  expect(await advance(bill)).toBe('refused');
  minutesLater(2.5);
  expect(await advance(bill)).toBe('refused'); // Its time is over, but the ledger may still lag.
  expect(await hash()).toBe(first);
  minutesLater(2);
  expect(await advance(bill)).toBe('returned');
  expect(await hash()).not.toBe(first);
  expect(euros()).toBe(250);
});

it('leaves a refund to a person when it is too old to be sure about', async () => {
  const bill = await found('12333');
  let arrivals = 0;
  ledger.control.before = () => { if (++arrivals > 1) throw new TypeError('network'); };
  await pay(bill);
  ledger.control.before = null;
  minutesLater(8 * 24 * 60);
  phone = h.createBrowser(ana, key); // Signed in again by then.
  expect(await advance(bill)).toBe('refused');
  expect(euros()).toBeLessThan(250);
});

it('says paid only after the company confirmed', async () => {
  const bill = await found('12344');
  expect((await pay(bill)).kind).toBe('arrived');
  expect((await mine()).payments[0].state).toBe('paid');
  expect(await advance(bill)).toBe('paid');
  expect(await notices()).toEqual([]);
  await h.db.exec(`update bills.payments set paid_at = paid_at - interval '2 minutes'`);
  expect(await advance(bill)).toBe('confirmed');
  expect(await notices()).toEqual([['bill_paid', null]]);
});

it('finds its way after a lost answer, and never pays twice', async () => {
  const bill = await found('12345');
  phone.network.loseReply = '/bills/pay';
  expect((await pay(bill)).kind).toBe('arrived');
  phone.network.loseReply = null;
  expect(await advance(bill)).toBe('confirmed');
  expect(await pay(bill)).toEqual({ kind: 'refused', reason: 'already-paid' });
  expect(euros()).toBeCloseTo(250 - bill.cents / 100);
});

it('can be paid again when the first payment never went out', async () => {
  const bill = await found('12345');
  ledger.control.submit = 'never-arrives';
  expect((await pay(bill)).kind).toBe('checking');
  expect((await mine()).payments).toMatchObject([{ state: 'paying' }]);
  // Someone else can't pay it while that is open.
  ledger.control.submit = 'ok';
  expect(await find('12345', eva, await open(eva))).toEqual({ kind: 'refused', reason: 'already-paid' });
  minutesLater(7);
  expect(await advance(bill)).toBe('not-sent');
  // Nothing is left to finish.
  await h.db.query('insert into bills.server(url) values ($1)', [h.base]);
  await later(3);
  expect(await tick()).toBeNull();
  expect((await mine()).payments).toEqual([]);
  expect((await pay(bill)).kind).toBe('arrived');
  expect(euros()).toBeCloseTo(250 - bill.cents / 100);
});

/** What the database does every minute, up to the answer of the payment server. */
const tick = async () => {
  await h.db.exec('delete from net.sent; select bills.go_on()');
  const [sent] = (await h.db.query<{ url: string; body: { ticket: string } }>('select * from net.sent')).rows;
  if (!sent) return null;
  const knock = (ticket: string) => h.server(new Request(sent.url, { method: 'POST', body: JSON.stringify({ ticket }), headers: { 'Content-Type': 'application/json' } }));
  return { status: (await knock(sent.body.ticket)).status, knock, ticket: sent.body.ticket };
};
const later = (minutes: number) => h.db.exec(`update bills.payments set quoted_at = quoted_at - interval '${minutes} minutes', paid_at = paid_at - interval '${minutes} minutes';
  update bills.looks set again_at = again_at - interval '${minutes} minutes'`);

it('finishes what was left open while the app is closed', async () => {
  await h.db.query('insert into bills.server(url) values ($1)', [h.base]);
  // One refund got stuck, one company needs time, and of one payment the answer got lost.
  const refund = await found('12333');
  let arrivals = 0;
  ledger.control.before = () => { if (++arrivals > 1) throw new TypeError('network'); };
  await pay(refund);
  ledger.control.before = null;
  const slow = await found('12344');
  await pay(slow);
  const lost = await found('12345');
  await pay(lost);
  await h.db.query(`update bills.payments set state = 'paying', receipt = null, paid_at = null where id = $1`, [lost.id]);
  const states = async () => Object.fromEntries((await h.db.query<{ code: string; state: string }>('select code, state from bills.payments')).rows.map(row => [row.code, row.state]));
  expect(await states()).toEqual({ 12333: 'refused', 12344: 'paid', 12345: 'paying' });
  expect(await tick()).toBeNull(); // The app itself has the first two minutes.
  await later(3);
  expect((await tick())?.status).toBe(200);
  expect(await states()).toEqual({ 12333: 'returned', 12344: 'confirmed', 12345: 'confirmed' });
  expect(euros()).toBeCloseTo(250 - (slow.cents + lost.cents) / 100);
  await later(60);
  expect(await tick()).toBeNull();
});

it('asks less and less often, and tells the security watch after a day', async () => {
  await h.db.query('insert into bills.server(url) values ($1)', [h.base]);
  await pay(await found('12333'));
  await h.db.exec(`update bills.payments set state = 'refused', returned_at = null, refund_max_time = 1, refund_hash = repeat('0', 64)`); // Too old to be sure about.
  await later(3);
  const waits = [];
  for (let n = 0; n < 9; n++) {
    expect((await tick())?.status).toBe(200);
    expect(await tick()).toBeNull();
    waits.push(Math.round((await h.db.query<{ m: number }>('select extract(epoch from again_at - now())::float8 / 60 as m from bills.looks')).rows[0].m));
    await later(61);
  }
  expect(waits).toEqual([1, 2, 4, 8, 16, 32, 60, 60, 60]);
  // Someone has to look at it, so the security watch counts it after a day.
  const watched = async () => (await h.db.query<{ n: number }>(`select security_watch.count_now('open_bills', now() - interval '60 days')::int n`)).rows[0].n;
  expect(await watched()).toBe(0);
  await later(24 * 60);
  expect(await watched()).toBe(1);
});

it('goes on only for a fresh ticket from the database', async () => {
  await pay(await found('12344'));
  await later(3);
  expect(await tick()).toBeNull(); // No address is set, as on a new project.
  await h.db.query('insert into bills.server(url) values ($1)', [h.base]);
  const first = await tick();
  expect(first!.status).toBe(200);
  expect((await first!.knock(first!.ticket)).status).toBe(401); // Used.
  expect((await first!.knock('a'.repeat(72))).status).toBe(401);
  expect((await first!.knock('')).status).toBe(401);
  await h.db.exec(`update bills.payments set state = 'paid', receipt = null; delete from bills.looks; delete from net.sent; select bills.go_on(); update bills.server set ticket_until = now() - interval '1 second'`);
  const late = (await h.db.query<{ body: { ticket: string } }>('select body from net.sent')).rows[0].body.ticket;
  expect((await first!.knock(late)).status).toBe(401);
  for (const call of [`public.stellar_due_bills('x')`, `(select url from bills.server)`, 'bills.go_on()']) await expect(h.as(ana, call)).rejects.toThrow(/permission denied/);
});

it('takes the amount from the bill, and keeps all rules for sending', async () => {
  const bill = await found('12345');
  expect((await pay(bill, phone, ana, 1)).kind).not.toBe('arrived');
  // Without a bill, nobody can pay Alprax by mistake.
  expect((await phone.euros(noWait).pay({ ownerId: ana, source: phone.source, destination: treasury.publicKey(), amount: '1.00' }, () => {})).kind).not.toBe('arrived');
  expect(euros()).toBe(250);
  await h.db.exec('update stellar_payments.settings set payments_open = false');
  expect(await pay(bill)).toEqual({ kind: 'refused', reason: 'stopped' });
  await h.db.exec('update stellar_payments.settings set payments_open = true, max_payment_cents = 100');
  expect(await pay(bill)).toEqual({ kind: 'refused', reason: 'payment-limit' });
  await h.db.exec(`update stellar_payments.settings set max_payment_cents = 50000; update bills.payments set quoted_at = now() - interval '16 minutes'`);
  expect(await pay(bill)).toEqual({ kind: 'refused', reason: 'too-old' });
  await h.db.exec('delete from identity_checks.test_accounts; update bills.payments set quoted_at = now()');
  expect(await pay(bill)).toEqual({ kind: 'refused', reason: 'identity' });
  expect(euros()).toBe(250);
});

it("doesn't touch someone else's bill", async () => {
  const bill = await found('12345'), other = await open(eva);
  expect((await pay(bill, other, eva)).kind).not.toBe('arrived');
  await expect(other.euros(noWait).advanceBill(eva, bill.id)).rejects.toThrow();
  await expect(h.as(eva, `public.save_bill('${bill.id}', 'Mine')`)).rejects.toThrow('Unknown bill');
  expect(euros(other)).toBe(250);
  for (const call of [`public.stellar_settle_bill('${ana}', '${bill.id}', 'refused', null)`, `bills.visible('${ana}', 'XK')`, `(select count(*) from bills.payments)`]) {
    await expect(h.as(ana, call)).rejects.toThrow(/permission denied/);
  }
  const { error } = await h.rpc('settle_bill', { p_owner: ana, p_bill: bill.id, p_state: 'refused', p_receipt: null });
  expect(error).toBeNull(); // A bill that wasn't paid can't be refused, so nothing is given back.
  expect(await advance(bill)).toBe('quote');
});

it('keeps a bill under its own name, and what it knows is in the data download', async () => {
  const bill = await found('12345');
  await h.as(ana, `public.save_bill('${bill.id}', ' Mum''s electricity ')`);
  expect((await mine()).saved).toMatchObject([{ name: "Mum's electricity", company: POWER, code: '12345', done: false }]);
  await pay(bill);
  expect((await mine()).saved[0].done).toBe(true);
  expect((await mine()).payments[0].name).toBe("Mum's electricity");
  expect(await notices()).toEqual([['bill_paid', "Mum's electricity"]]);
  await h.as(ana, `public.forget_bill('${(await mine()).saved[0].id}')`);
  expect((await mine()).saved).toEqual([]);
});
