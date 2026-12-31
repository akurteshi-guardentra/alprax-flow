import { Keypair, Networks, type Transaction } from '@stellar/stellar-sdk';
import { supabase } from '@/integrations/supabase/client';
import { decryptStellarSecret } from '@/lib/security/encryption';
import { SUPABASE_URL } from '@/config/supabase';
import { captureWalletSession } from './wallet-session';
import { createStellarAttemptJournal } from './attempt-journal';
import { buildEuroPayment } from './euro-payment';
import { readOpening } from './euro-account';
import { EURO, hex, toUnits } from './euro';
import { euroIssuer } from './euro-config';

const horizon = 'https://horizon-testnet.stellar.org';

type Order = { ownerId: string; source: string; destination: string; /** Euros as text, like "12.50". */ amount: string;
  /** Pays this bill, so the money goes to Alprax. The server takes the amount from the bill. */ bill?: string };
/** A bill as the company answered it. The amount is what has to be paid now. */
export type FoundBill = { id: string; company: string; code: string; holder: string; period: string; due: string; cents: number };
/** Why the server said no. Unknown reasons may come later: treat them as "not now". */
export type Refusal = 'stopped' | 'identity' | 'paused' | 'payment-limit' | 'day-limit' | 'waiting' | 'too-little' | 'cannot-receive' | 'not-open' | (string & {});
export type EuroOutcome =
  | { kind: 'arrived'; hash: string }
  /** Known not to have left, and it never will. It is safe to try again. */
  | { kind: 'not-sent' }
  | { kind: 'refused'; reason: Refusal }
  /** May still arrive. Must not be sent again. */
  | { kind: 'checking' };
export type EuroLimits = { block: Refusal | null; paymentCents: number; dayCents: number; leftCents: number };

export type EuroDependencies = {
  /** Address of the payment server. */
  base: string;
  /** Public key of Alprax's account, built into the app. */
  issuer: string;
  client: typeof supabase;
  decrypt: typeof decryptStellarSecret;
  storage: Storage;
  locks: LockManager;
  fetcher?: typeof fetch;
  wait?: (ms: number) => Promise<void>;
};

export function browserEuros() {
  if (!euroIssuer) throw new Error('Test euros are off');
  return createEuroClient({ base: `${new URL(SUPABASE_URL).origin}/functions/v1/stellar-payments`, issuer: euroIssuer,
    client: supabase, decrypt: decryptStellarSecret, storage: localStorage, locks: navigator.locks });
}

/** Everything a person does with test euros. Never shows or needs XLM. */
export function createEuroClient({ base, issuer, client, decrypt, storage, locks, fetcher = fetch, wait = ms => new Promise(done => setTimeout(done, ms)) }: EuroDependencies) {
  type Scope = Awaited<ReturnType<typeof captureWalletSession>>;

  async function ask(scope: Scope, path: string, body: object, signal?: AbortSignal): Promise<Record<string, unknown>> {
    const timeout = AbortSignal.timeout(60_000);
    const response = await fetcher(base + path, { method: 'POST', redirect: 'error', credentials: 'omit', cache: 'no-store',
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      headers: { Authorization: `Bearer ${scope.accessToken()}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (response.status !== 200) throw new Error('Payment server unavailable');
    const answer = await response.json();
    scope.assertCurrentOwner();
    return answer;
  }

  async function inSession<T>(ownerId: string, run: (scope: Scope) => Promise<T>, signal?: AbortSignal): Promise<T> {
    const scope = await captureWalletSession(client.auth, ownerId, signal);
    try { return await run(scope); } finally { scope.close(); }
  }

  /** Signs with the key that only this person can unlock. */
  async function sign(scope: Scope, ownerId: string, source: string, tx: Transaction) {
    const { data, error } = await client.from('stellar_accounts').select('user_id, public_key, encrypted_secret')
      .eq('user_id', ownerId).eq('public_key', source).single();
    await scope.assertOwner();
    if (error || data?.user_id !== ownerId || data.public_key !== source || !data.encrypted_secret) throw new Error('Wallet unavailable');
    const key = Keypair.fromSecret(await decrypt(data.encrypted_secret, ownerId));
    scope.assertCurrentOwner();
    if (key.publicKey() !== source) throw new Error('Wallet unavailable');
    tx.sign(key);
  }

  /** Euros in the smallest unit and the last used number, or null while the account isn't open. */
  async function readAccount(id: string) {
    const response = await fetcher(`${horizon}/accounts/${id}`, { cache: 'no-store', signal: AbortSignal.timeout(20_000) });
    if (response.status === 404) return null;
    if (response.status !== 200) throw new Error('Ledger unavailable');
    const { balances, sequence, signers } = await response.json() as { sequence: string; signers: { key: string }[]; balances: Record<string, unknown>[] };
    const line = balances.find(b => b.asset_code === EURO && b.asset_issuer === issuer && b.is_authorized === true);
    return line && signers.some(s => s.key === issuer) ? { euros: toUnits(String(line.balance)), sequence } : null;
  }

  const journalFor = (scope: Scope, ownerId: string, source: string) => createStellarAttemptJournal(ownerId, source,
    { storage, locks, assertOwner: scope.assertOwner, assertCurrentOwner: scope.assertCurrentOwner });

  /** Asks what became of the payment saved here. Null when nothing is saved. */
  async function settle(scope: Scope, ownerId: string, source: string, signal?: AbortSignal) {
    const journal = journalFor(scope, ownerId, source);
    const attempt = await journal.read();
    if (!attempt) return null;
    let outcome: EuroOutcome = { kind: 'checking' };
    try {
      const { status } = await ask(scope, '/check', { source, hash: attempt.hash }, signal);
      if (status === 'confirmed') outcome = { kind: 'arrived', hash: attempt.hash };
      else if (status === 'failed' || status === 'expired' || status === 'absent') outcome = { kind: 'not-sent' };
    } catch { /* Still open. */ }
    if (outcome.kind !== 'checking') await journal.release(attempt.hash);
    return { attempt, outcome };
  }

  return {
    readAccount,

    /** Makes the account ready for euros. Safe to repeat. */
    open: (ownerId: string, source: string, signal?: AbortSignal) => inSession(ownerId, async scope => {
      for (let tries = 0; tries < 6; tries++) {
        if (tries) await wait(1000 * tries);
        const prepared = await ask(scope, '/account/prepare', { source }, signal);
        if (prepared.status === 'ready') return;
        if (prepared.status === 'retry') continue; // Very many people are opening one right now.
        if (prepared.status !== 'sign') throw new Error(`Account not opened: ${prepared.reason}`);
        const opening = readOpening(String(prepared.envelope), issuer, source);
        await sign(scope, ownerId, source, opening);
        const { status, reason } = await ask(scope, '/account/open', { source, envelope: opening.toXDR() }, signal);
        if (status === 'ready') return;
        if (status !== 'retry') throw new Error(`Account not opened: ${reason}`);
      }
      throw new Error('Account not opened');
    }, signal),

    /** Asks for more test money. Null when it is there, or why not. */
    topUp: (ownerId: string, source: string, signal?: AbortSignal): Promise<string | null> => inSession(ownerId, async scope => {
      const { status, reason } = await ask(scope, '/top-up', { source }, signal);
      if (status === 'refused') return String(reason);
      if (status !== 'ready') throw new Error('No test money');
      return null;
    }, signal),

    limits: (ownerId: string, signal?: AbortSignal): Promise<EuroLimits> => inSession(ownerId, async scope => {
      const answer = await ask(scope, '/limits', {}, signal);
      const cents = (value: unknown) => {
        if (!Number.isSafeInteger(value)) throw new Error('Limits unavailable');
        return value as number;
      };
      return { block: (answer.block as string | null) ?? null, paymentCents: cents(answer.payment_cents),
        dayCents: cents(answer.day_cents), leftCents: cents(answer.left_cents) };
    }, signal),

    /** Sends once. Every doubt ends in 'checking', never in a second payment. */
    pay: (order: Order, assertCurrentReview: () => void, signal?: AbortSignal): Promise<EuroOutcome> => inSession(order.ownerId, async scope => {
      const { ownerId, source, destination, amount, bill } = order;
      const earlier = await settle(scope, ownerId, source, signal);
      if (earlier?.outcome.kind === 'checking') return { kind: 'refused', reason: 'waiting' };
      // The one saved here may have been this very order, sent just before the page was closed.
      // For a bill the server knows, because two bills can look the same here.
      if (!bill && earlier?.outcome.kind === 'arrived' && earlier.attempt.destination === destination
        && toUnits(earlier.attempt.amount) === toUnits(amount)) return earlier.outcome;
      const journal = journalFor(scope, ownerId, source);
      for (let tries = 0; ; tries++) {
        const account = await readAccount(source);
        if (!account) return { kind: 'refused', reason: 'not-open' };
        const tx = buildEuroPayment({ source, destination, amount, issuer, sequence: account.sequence, nowSeconds: Math.floor(Date.now() / 1000) });
        assertCurrentReview();
        await sign(scope, ownerId, source, tx);
        const hash = hex(tx.hash());
        const guard = await journal.reserve({ hash, source, destination, amount, network: Networks.TESTNET });
        guard(); assertCurrentReview();
        let answer: Record<string, unknown> = { status: 'unresolved' };
        try {
          answer = await (bill ? ask(scope, '/bills/pay', { source, bill, envelope: tx.toXDR() }, signal)
            : ask(scope, '/pay', { source, destination, amount, envelope: tx.toXDR() }, signal));
        } catch { /* Asked below. */ }
        if (answer.status === 'refused') {
          await journal.release(hash);
          // 'retry': another payment from this account has just gone through. 'abandoned':
          // the same order was given up within this second, so it needs a new time limit.
          if ((answer.reason === 'retry' || answer.reason === 'abandoned') && tries < 2) { await wait(1500); continue; }
          return { kind: 'refused', reason: String(answer.reason) };
        }
        if (answer.status === 'confirmed') { await journal.release(hash); return { kind: 'arrived', hash }; }
        for (const pause of [0, 2000, 4000]) {
          if (pause) await wait(pause);
          const settled = await settle(scope, ownerId, source, signal);
          if (settled && settled.outcome.kind !== 'checking') return settled.outcome;
        }
        return { kind: 'checking' };
      }
    }, signal),

    /** Asks a company what one of its customers has to pay, or why there is nothing to pay. */
    lookUpBill: (ownerId: string, company: string, code: string, signal?: AbortSignal) => inSession(ownerId, async scope => {
      const { status, reason, bill } = await ask(scope, '/bills/look-up', { company, code }, signal);
      if (status === 'refused') return { kind: 'refused' as const, reason: String(reason) };
      if (status !== 'ok') throw new Error('Bill unavailable');
      return { kind: 'found' as const, bill: bill as FoundBill };
    }, signal),

    /** Lets the server finish a bill: hand the money to the company, or give it back. Answers how far it got. */
    advanceBill: (ownerId: string, bill: string, signal?: AbortSignal) =>
      inSession(ownerId, async scope => String((await ask(scope, '/bills/progress', { bill }, signal)).status), signal),

    /** Asks again about the payment saved here. Never sends. */
    check: (ownerId: string, source: string, signal?: AbortSignal) => inSession(ownerId, scope => settle(scope, ownerId, source, signal), signal),
  };
}
