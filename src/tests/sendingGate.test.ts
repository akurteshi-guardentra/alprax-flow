// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Keypair } from '@stellar/stellar-sdk';

vi.mock('@/lib/stellar/config', () => ({ server: {}, networkPassphrase: 'Test SDF Network ; September 2015' }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));
vi.mock('@/utils/error-tracking', () => ({ captureError() {} }));
import { createPaymentHarness } from './support/paymentHarness';

const network = 'Test SDF Network ; September 2015';
const euro = `EUR:${Keypair.random().publicKey()}`;
const id = (n: number) => `${String(n).repeat(8)}-1111-4111-8111-111111111111`;
const [ana, ben, eva] = [1, 2, 3].map(id);
const wallet: Record<string, string> = {};
let h: Awaited<ReturnType<typeof createPaymentHarness>>;
let count: number;

/** A person with a wallet who has passed the ID check, unless told otherwise. */
async function person(owner: string, passed = true) {
  wallet[owner] = Keypair.random().publicKey();
  await h.db.query('insert into stellar_payments.wallets values ($1,$2,$3)', [network, wallet[owner], owner]);
  await h.db.query('insert into auth.users(id, email) values ($1,$2)', [owner, `${owner[0]}@example.com`]);
  if (passed) await h.allow(owner);
}
const args = (owner: string, to: string, euros: number, n = ++count) => ({ p_owner: owner, p_network: network, p_source: wallet[owner], p_destination: to,
  p_hash: n.toString(16).padStart(64, '0'), p_amount: Math.round(euros * 1e7), p_fee: 100, p_sequence: n, p_max_time: 4102444800, p_asset: euro });
async function pay(owner: string, to: string, euros: number, ago = '0 seconds') {
  const { data, error } = await h.rpc('reserve_attempt', args(owner, to, euros));
  if (error) return error;
  const [{ attempt_id }] = data as { attempt_id: string }[];
  await h.db.exec('alter table stellar_payments.attempts disable trigger preserve_attempt');
  await h.db.query("update stellar_payments.attempts set state='confirmed', ledger=1, created_at=created_at-$2::interval where id=$1", [attempt_id, ago]);
  await h.db.exec('alter table stellar_payments.attempts enable trigger preserve_attempt');
  return null;
}
const stranger = () => Keypair.random().publicKey();
const block = (owner: string) => h.as(owner, 'public.my_sending_block()');
type Alert = { id: string; rule: string; state: string; hits: number; email: string; mine: boolean; payments: { cents: number; other: string; out: boolean }[]; decisions: { note: string }[] };
const alerts = async () => await h.as(eva, 'public.payment_alerts()') as Alert[];
const rules = async () => (await alerts()).map(alert => `${alert.email[0]} ${alert.rule}`).sort();
const decide = (alert: string, decision: string, note = 'Looked at it', who = eva) => h.as(who, 'public.decide_payment_alert($1,$2,$3)', [alert, decision, note]);

beforeEach(async () => {
  count = 0;
  h = await createPaymentHarness(fetch);
  for (const owner of [ana, ben, eva]) await person(owner);
  await h.db.query('insert into stellar_payments.reviewers values ($1)', [eva]);
  // The limits have tests of their own.
  await h.db.exec('update stellar_payments.settings set max_payment_cents = 100000000, max_day_cents = 100000000');
});
afterEach(() => h.close());

it('refuses a payment until the newest finished ID check has passed', async () => {
  const kim = id(4);
  await person(kim, false);
  const refused = { code: 'AX001', details: 'identity' };
  const check = async (n: number, state: string) => {
    await h.db.query('select public.identity_check_started($1,$2)', [kim, id(n)]);
    await h.db.query('select public.identity_check_result($1,$2,$3,clock_timestamp())', [kim, id(n), state]);
  };
  expect(await pay(kim, wallet[ben], 1)).toEqual(refused);
  expect(await block(kim)).toBe('identity');
  for (const state of ['started', 'checking', 'declined', 'closed']) {
    await check(7, state);
    expect(await pay(kim, wallet[ben], 1)).toEqual(refused);
  }
  expect((await h.db.query('select 1 from stellar_payments.attempts')).rows).toEqual([]);
  await check(7, 'approved');
  expect(await block(kim)).toBeNull();
  expect(await pay(kim, wallet[ben], 1)).toBeNull();
  await check(8, 'started'); // Trying the check again takes nothing away.
  expect(await pay(kim, wallet[ben], 1)).toBeNull();
  await check(8, 'checking');
  expect(await pay(kim, wallet[ben], 1)).toEqual(refused);
});

it('lets everyone send test money while no check is needed, but never real money', async () => {
  const kim = id(4);
  await person(kim, false);
  const passed = async (network: string) => (await h.db.query<{ ok: boolean }>('select identity_checks.passed($1,$2) as ok', [kim, network])).rows[0].ok;
  const needed = async () => (await h.db.query<{ ok: boolean }>('select public.identity_check_needed() as ok')).rows[0].ok;
  const testnet = 'Test SDF Network ; September 2015', real = 'Public Global Stellar Network ; September 2015';
  expect([await needed(), await passed(testnet), await passed(real)]).toEqual([true, false, false]);
  await h.db.exec('update identity_checks.settings set needed_on_testnet = false');
  expect([await needed(), await passed(testnet), await passed(real)]).toEqual([false, true, false]);
  expect(await block(kim)).toBeNull();
  expect(await pay(kim, wallet[ben], 1)).toBeNull();
});

it('still answers for a payment recorded before the person was blocked', async () => {
  const payment = args(ana, wallet[ben], 1);
  expect((await h.rpc('reserve_attempt', payment)).data).toMatchObject([{ newly_reserved: true }]);
  await h.db.query('delete from identity_checks.test_accounts where owner=$1', [ana]);
  expect((await h.rpc('reserve_attempt', payment)).data).toMatchObject([{ newly_reserved: false }]);
  expect((await h.rpc('reserve_attempt', { ...payment, p_asset: 'XLM' })).error).toBeTruthy();
});

it('counts test accounts only on the test network', async () => {
  const passed = async (net: string) => Object.values((await h.db.query<Record<string, boolean>>('select identity_checks.passed($1,$2)', [ana, net])).rows[0])[0];
  expect(await passed(network)).toBe(true);
  expect(await passed('Public Global Stellar Network ; September 2015')).toBe(false);
});

it('leaves ordinary payments alone', async () => {
  for (let i = 0; i < 5; i++) await pay(ana, wallet[ben], 150);
  expect(await alerts()).toEqual([]);
});

it.each<[string, string[], () => Promise<void>]>([
  ['one large payment', ['1 large_payment'], async () => { await pay(ana, wallet[ben], 999.99); await pay(ana, wallet[ben], 1000); }],
  ['payments split just below it', ['1 just_below'], async () => { for (const sum of [900, 999.99, 800]) await pay(ana, wallet[ben], sum); }],
  ['many payments', ['1 many_payments'], async () => { for (let i = 0; i < 10; i++) await pay(ana, wallet[ben], 1); }],
  ['many recipients', ['1 many_recipients'], async () => { for (let i = 0; i < 6; i++) await pay(ana, stranger(), 1); }],
  ['a high total over weeks', ['1 high_total'], async () => { for (let i = 0; i < 10; i++) await pay(ana, wallet[ben], 500, `${i + 2} days`); }],
  ['money sent straight on', ['2 pass_through'], async () => { await pay(ana, wallet[ben], 300); await pay(ben, stranger(), 240); }],
])('makes an alert for %s', async (_, expected, act) => {
  await act();
  expect(await rules()).toEqual(expected);
});

it('makes an alert about someone whom many people pay', async () => {
  for (const n of [4, 5, 6, 7, 8]) { await person(id(n)); await pay(id(n), wallet[ben], 5); }
  expect(await rules()).toEqual(['2 many_senders']);
});

it('forgets payments older than the period', async () => {
  for (let i = 0; i < 9; i++) await pay(ana, wallet[ben], 1, '25 hours');
  await pay(ana, wallet[ben], 1);
  expect(await alerts()).toEqual([]);
});

it('lets a reviewer pause a person and let them send again', async () => {
  await pay(ana, wallet[ben], 1000);
  await pay(ana, wallet[ben], 2000);
  const [alert] = await alerts();
  expect(alert).toMatchObject({ rule: 'large_payment', state: 'open', hits: 2, mine: false, payments: [{ cents: 200000, other: '2@example.com', out: true }, { cents: 100000 }] });
  expect(await block(ana)).toBeNull(); // An alert alone stops nothing and shows nothing.
  await decide(alert.id, 'pause');
  expect(await block(ana)).toBe('paused');
  expect(await pay(ana, wallet[ben], 1)).toEqual({ code: 'AX001', details: 'paused' });
  expect(await pay(ben, wallet[ana], 1)).toBeNull();
  await decide(alert.id, 'fine', 'Sold a car');
  expect(await pay(ana, wallet[ben], 1)).toBeNull();
  expect((await alerts())[0]).toMatchObject({ state: 'fine', decisions: [{ note: 'Sold a car' }, { note: 'Looked at it' }] });
  await expect(decide(alert.id, 'pause')).rejects.toThrow('closed');
  await pay(ana, wallet[ben], 1000); // Something new makes a new alert.
  expect((await alerts()).map(({ state, hits }) => [state, hits])).toEqual([['open', 1], ['fine', 2]]);
});

it('does not count again what was found fine', async () => {
  for (let i = 0; i < 10; i++) await pay(ana, wallet[ben], 1);
  await decide((await alerts())[0].id, 'fine');
  await pay(ana, wallet[ben], 1);
  expect((await alerts()).map(alert => alert.state)).toEqual(['fine']);
});

it('is closed to everyone but reviewers with a sign-in code', async () => {
  await pay(ana, wallet[ben], 1000);
  await pay(eva, wallet[ben], 1000);
  const access = (owner: string, aal?: string) => h.as(owner, 'public.my_review_access()', [], aal);
  expect([await access(ana), await access(eva, 'aal1'), await access(eva)]).toEqual(['none', 'code_needed', 'ok']);
  const list = await alerts(), hers = list.find(alert => alert.mine)!, other = list.find(alert => !alert.mine)!;
  await expect(h.as(eva, 'public.payment_alerts()', [], 'aal1')).rejects.toThrow('Not a reviewer');
  await expect(h.as(ana, 'public.payment_alerts()')).rejects.toThrow('Not a reviewer');
  await expect(decide(other.id, 'fine', 'mine', ana)).rejects.toThrow('Not a reviewer');
  await expect(decide(hers.id, 'fine')).rejects.toThrow('Someone else');
  await expect(decide(other.id, 'fine', ' ')).rejects.toThrow('check constraint');
  await decide(other.id, 'fine');
  await expect(h.db.exec('delete from stellar_payments.alert_decisions')).rejects.toThrow('retained');
  for (const sql of ["stellar_payments.refusal(null,null,null,null,null)", 'identity_checks.passed(null,null)', '(select count(*) from stellar_payments.alerts)'])
    await expect(h.as(ana, sql)).rejects.toThrow('permission denied');
});
