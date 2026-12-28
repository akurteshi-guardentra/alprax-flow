// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Account, Keypair, Networks, Transaction } from '@stellar/stellar-sdk';

const ledger = vi.hoisted(() => ({ server: {} as Record<string, unknown> }));
vi.mock('@/lib/stellar/config', () => ({ server: ledger.server, networkPassphrase: 'Test SDF Network ; September 2015' }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));
vi.mock('@/utils/error-tracking', () => ({ captureError() {} }));
import { createPaymentHarness } from './support/paymentHarness';

const alice = '11111111-1111-4111-8111-111111111111';
const mallory = '22222222-2222-4222-8222-222222222222';
const noWait = async () => {};
const hex = (tx: Transaction) => Buffer.from(tx.hash()).toString('hex');
let harness: Awaited<ReturnType<typeof createPaymentHarness>>;
let signer: Keypair, destination: string, applied: Map<string, Transaction>, sequence: bigint, submit: 'ok' | 'lose-reply' | 'never-arrives';

beforeEach(async () => {
  signer = Keypair.random(); destination = Keypair.random().publicKey();
  applied = new Map(); submit = 'ok';
  sequence = 13835058055282163n; // A real sequence number is larger than 2^53.
  Object.assign(ledger.server, {
    loadAccount: async () => new Account(signer.publicKey(), String(sequence)),
    fetchBaseFee: async () => 100,
    submitTransaction: async (tx: Transaction) => {
      if (submit === 'never-arrives') throw new Error('network');
      if (BigInt(tx.sequence) !== sequence + 1n) throw new Error('SEQUENCE_ERROR');
      sequence++; applied.set(hex(tx), tx);
      if (submit === 'lose-reply') throw new Error('timeout');
      return { hash: hex(tx), ledger: 42, successful: true };
    },
  });
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  harness = await createPaymentHarness((async (input: string) => {
    const [, kind, id] = new URL(input).pathname.split('/');
    if (kind === 'ledgers') return json({ _embedded: { records: [{ sequence: 99, closed_at: new Date().toISOString() }] } });
    if (kind === 'accounts') return json({ account_id: id, sequence: String(sequence), thresholds: { low_threshold: 0, med_threshold: 0 },
      signers: [{ key: id, type: 'ed25519_public_key', weight: 1 }] });
    const tx = applied.get(id);
    return tx ? json({ hash: id, ledger: 42, successful: true, envelope_xdr: tx.toXDR() }) : json({}, 404);
  }) as typeof fetch);
  await harness.allow(alice);
}, 30_000); // Starting the database is slow on a busy machine.
afterEach(async () => { vi.restoreAllMocks(); await harness.close(); });

/** Pay as if it were 7 minutes ago, so the payment's time limit has passed since. */
async function earlier<T>(run: () => Promise<T>) {
  const now = Date.now.bind(Date);
  const clock = vi.spyOn(Date, 'now').mockImplementation(() => now() - 420_000);
  try { return await run(); } finally { clock.mockRestore(); }
}

it('confirms payments one after another', async () => {
  const browser = harness.createBrowser(alice, signer);
  await browser.prove();
  await browser.prove(); // Proving again is harmless.
  for (let i = 0; i < 3; i++) {
    expect(await browser.pay(destination, '1.5', noWait)).toMatchObject({ status: 'confirmed', ledger: 42, previous: false });
  }
  expect(applied.size).toBe(3);
  expect(browser.records.size).toBe(0);
  expect(await browser.check()).toBeNull();
});

it('needs proof of ownership, and nobody else can claim or use the wallet', async () => {
  const browser = harness.createBrowser(alice, signer);
  expect((await browser.pay(destination, '1', noWait)).status).not.toBe('confirmed');
  await browser.prove();
  const thief = harness.createBrowser(mallory, Keypair.random());
  await expect(harness.createBrowser(mallory, signer).prove()).rejects.toThrow();
  expect((await thief.pay(destination, '1', noWait)).status).not.toBe('confirmed');
  expect(applied.size).toBe(0);
});

it('finds the payment when the network loses the submit reply', async () => {
  const browser = harness.createBrowser(alice, signer);
  await browser.prove();
  submit = 'lose-reply';
  expect(await browser.pay(destination, '1', noWait)).toMatchObject({ status: 'confirmed', previous: false });
  expect(applied.size).toBe(1);
});

it('never sends twice while a dropped payment is still open', async () => {
  const browser = harness.createBrowser(alice, signer);
  await browser.prove();
  submit = 'never-arrives';
  expect((await browser.pay(destination, '1', noWait)).status).toBe('unresolved');
  submit = 'ok';
  // Still open: a second payment is refused, also from another device.
  expect(await browser.pay(destination, '1', noWait)).toMatchObject({ status: 'unresolved', previous: true });
  expect(await harness.createBrowser(alice, signer).pay(destination, '2', noWait)).toMatchObject({ status: 'absent', open: true });
  expect(applied.size).toBe(0);
});

it('frees the wallet from another device once the dropped payment has expired', async () => {
  const phone = harness.createBrowser(alice, signer), laptop = harness.createBrowser(alice, signer);
  await phone.prove();
  submit = 'never-arrives';
  await earlier(() => phone.pay(destination, '1', noWait));
  submit = 'ok';
  expect(await laptop.pay(destination, '1', noWait)).toMatchObject({ status: 'absent', open: false, previous: true });
  expect(await laptop.pay(destination, '1', noWait)).toMatchObject({ status: 'confirmed', previous: false });
  expect(applied.size).toBe(1);
});

it('releases a payment that can no longer happen', async () => {
  const browser = harness.createBrowser(alice, signer);
  await browser.prove();
  submit = 'never-arrives';
  await earlier(() => browser.pay(destination, '1', noWait));
  submit = 'ok';
  expect((await browser.check())?.confirmation).toMatchObject({ status: 'expired', ledger: 99 });
  expect(await browser.pay(destination, '1', noWait)).toMatchObject({ status: 'confirmed', previous: false });
  expect(applied.size).toBe(1);
});

it('keeps a payment open when its sequence number was used', async () => {
  const browser = harness.createBrowser(alice, signer);
  await browser.prove();
  submit = 'never-arrives';
  await earlier(() => browser.pay(destination, '1', noWait));
  sequence++; // Something else used the number, so expiry isn't proven.
  expect((await browser.check())?.confirmation.status).toBe('unresolved');
});

it('does not sign when the reservation reply is lost', async () => {
  const browser = harness.createBrowser(alice, signer);
  await browser.prove();
  browser.network.loseReply = '/reserve';
  expect((await earlier(() => browser.pay(destination, '1', noWait))).status).toBe('unresolved');
  expect(applied.size).toBe(0);
  browser.network.loseReply = null;
  expect((await browser.check())?.confirmation.status).toBe('expired');
  expect((await browser.pay(destination, '1', noWait)).status).toBe('confirmed');
});

it('sends once when two tabs confirm together', async () => {
  const browser = harness.createBrowser(alice, signer);
  await browser.prove();
  await Promise.allSettled([browser.pay(destination, '1', noWait), browser.pay(destination, '1', noWait)]);
  expect(applied.size).toBe(1);
});

it('survives a reload between sending and checking', async () => {
  const browser = harness.createBrowser(alice, signer);
  await browser.prove();
  submit = 'lose-reply';
  browser.network.loseReply = '/recover';
  expect((await browser.pay(destination, '2', noWait)).status).toBe('unresolved');
  browser.network.loseReply = null; // The page reloads and the user checks the status.
  const result = await browser.check();
  expect(result?.attempt.amount).toBe('2');
  expect(result?.confirmation.status).toBe('confirmed');
});

it('gives browsers no direct database access', async () => {
  for (const role of ['anon', 'authenticated']) {
    await harness.db.exec(`set role ${role}`);
    try {
      await expect(harness.db.query('select * from stellar_payments.attempts')).rejects.toThrow(/permission denied/);
      for (const call of [`stellar_resolve_wallet('${alice}', 'n', 's')`, `stellar_read_attempt('${alice}', '${alice}')`,
        `stellar_confirm_attempt('${alice}', '${alice}', 'n', 's', 'h', 'confirmed', 1)`]) {
        await expect(harness.db.query(`select * from public.${call}`)).rejects.toThrow(/permission denied/);
      }
    } finally { await harness.db.exec('reset role'); }
  }
  const { rows } = await harness.db.query<{ name: string }>(`select p.proname as name from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace where p.proname like 'stellar\\_%' and n.nspname = 'public'
    and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute'))`);
  expect(rows).toEqual([]);
});

it('answers only the allowed sites and known routes', async () => {
  const call = (path: string, init: RequestInit) => harness.server(new Request(harness.base + path, init));
  expect((await call('/reserve', { method: 'OPTIONS', headers: { Origin: 'https://evil.example' } })).status).toBe(403);
  const preflight = await call('/reserve', { method: 'OPTIONS', headers: { Origin: harness.origin } });
  expect([preflight.status, preflight.headers.get('Access-Control-Allow-Origin')]).toEqual([204, harness.origin]);
  expect((await call('/other', { method: 'POST' })).status).toBe(404);
  expect((await call('/reserve', { method: 'POST' })).status).toBe(401);
  expect(Networks.TESTNET).toBe('Test SDF Network ; September 2015');
});

it('asks accounts with an authenticator app for their code first', async () => {
  const challenged = async (level: string) => 'envelope' in await (await harness.server(new Request(`${harness.base}/ownership/challenge`, { method: 'POST',
    headers: { Authorization: `Bearer token-${alice}.${btoa(JSON.stringify({ aal: level }))}.x`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ source: signer.publicKey() }) }))).json();
  const withoutApp = await challenged('aal1');
  harness.factors.push({ status: 'verified' });
  expect([withoutApp, await challenged('aal1'), await challenged('aal2')]).toEqual([true, false, true]);
  expect((await harness.createBrowser(alice, signer).pay(destination, '1')).status).toBe('unresolved');
  expect(applied.size).toBe(0);
});
