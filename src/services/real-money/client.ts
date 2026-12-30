import { Keypair } from '@stellar/stellar-sdk';
import { supabase } from '@/integrations/supabase/client';
import { SUPABASE_URL } from '@/config/supabase';
import { captureWalletSession } from '@/services/stellar/wallet-session';
import { importKey, seal, toBytes, unseal } from './locks';
import { REAL, type Network } from './network';
import { read, units, type Kind, type Plan } from './transaction';
import { realMoneyKey } from './config';

export type RealPayment = { kind: Kind; out: boolean; hash: string; cents: number; xlm: string; state: 'reserved' | 'confirmed' | 'failed' | 'expired'; at: string };
export type RealState = { open: boolean; slot: number; ready: boolean; wallet: string | null; other: string | null; treasury: string; treasuryXlm: string;
  /** In the smallest unit. Null until the wallet is set up. */ euros: string | null;
  paymentCents: number; dayLeftCents: number; buyLeftCents: number;
  returnTo: { address: string; memo: string | null; memoType: 'id' | 'text' | null } | null; payments: RealPayment[] };
export type Prepared = { kind: Kind; cents: number; xlm: string; envelope: string };
export type RealOutcome = { kind: 'done'; hash: string } | { kind: 'not-sent' } | { kind: 'refused'; reason: string }
  /** May still go through. The same transaction is asked about again, never a new one. */
  | { kind: 'checking' };
type Saved = Prepared & { owner: string };

export type RealDependencies = { base: string; /** Alprax's real-money account, built into the app. */ treasury: string; network: Network;
  client: Pick<typeof supabase, 'auth'>; storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>; locks: Pick<LockManager, 'request'>; fetcher?: typeof fetch };

export class RealRefusal extends Error { constructor(readonly reason: string) { super(reason); } }

export function browserRealMoney() {
  if (!realMoneyKey) throw new Error('The real-money test is off');
  return createRealMoneyClient({ base: `${new URL(SUPABASE_URL).origin}/functions/v1/real-money-test`, treasury: realMoneyKey, network: REAL,
    client: supabase, storage: localStorage, locks: navigator.locks });
}

export function createRealMoneyClient({ base, treasury, network, client, storage, locks, fetcher = fetch }: RealDependencies) {
  type Scope = Awaited<ReturnType<typeof captureWalletSession>>;
  const slot = (owner: string) => `alprax:real-money:sending:${owner}`;

  async function ask<T>(scope: Scope, path: string, body: object = {}): Promise<T> {
    const response = await fetcher(base + path, { method: 'POST', redirect: 'error', credentials: 'omit', cache: 'no-store', signal: AbortSignal.timeout(90_000),
      headers: { Authorization: `Bearer ${scope.accessToken()}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (response.status !== 200) throw new Error('Real-money server unavailable');
    const answer = await response.json();
    scope.assertCurrentOwner();
    if (answer.status === 'refused') throw new RealRefusal(String(answer.reason));
    return answer as T;
  }
  async function inSession<T>(owner: string, run: (scope: Scope) => Promise<T>): Promise<T> {
    const scope = await captureWalletSession(client.auth, owner);
    try { return await run(scope); } finally { scope.close(); }
  }

  async function readState(scope: Scope): Promise<RealState> {
    const state = await ask<RealState>(scope, '/state');
    if (state.treasury !== treasury) throw new Error('Unexpected Alprax account');
    return state;
  }

  async function wallet(scope: Scope, owner: string, create: boolean): Promise<Keypair> {
    const answer = await ask<{ key: string; wallet: string | null; secret: string | null }>(scope, '/unlock');
    const locked = await importKey(toBytes(answer.key));
    let { wallet, secret } = answer;
    if (!wallet && create) {
      const made = Keypair.random();
      // The answer holds what is really saved, also when another tab was faster.
      ({ wallet, secret } = await ask<{ wallet: string; secret: string }>(scope, '/wallet',
        { wallet: made.publicKey(), secret: await seal(locked, new TextEncoder().encode(made.secret()), `${owner}:${made.publicKey()}`) }));
    }
    if (!wallet || !secret) throw new RealRefusal('not-allowed');
    // Opened again from what was saved, so money never goes to a wallet nobody can open.
    const pair = Keypair.fromSecret(new TextDecoder().decode(await unseal(locked, secret, `${owner}:${wallet}`)));
    if (pair.publicKey() !== wallet) throw new Error('Wallet unavailable');
    return pair;
  }

  const saved = (owner: string): Saved | null => {
    const text = storage.getItem(slot(owner));
    return text === null ? null : JSON.parse(text) as Saved;
  };
  async function deliver(scope: Scope, owner: string, { kind, cents, xlm, envelope }: Prepared): Promise<RealOutcome> {
    let outcome: RealOutcome = { kind: 'checking' };
    try {
      const { status, hash } = await ask<{ status: string; hash: string }>(scope, '/send', { kind, cents, xlm, envelope });
      if (status === 'confirmed') outcome = { kind: 'done', hash };
      else if (status === 'failed' || status === 'expired') outcome = { kind: 'not-sent' };
    } catch (error) {
      // Refused means it was never saved. After its time limit the server never takes it.
      if (error instanceof RealRefusal) outcome = error.reason === 'too-late' ? { kind: 'not-sent' } : { kind: 'refused', reason: error.reason };
    }
    if (outcome.kind !== 'checking') storage.removeItem(slot(owner));
    return outcome;
  }
  const oneAtATime = <T>(owner: string, run: () => Promise<T>): Promise<T> => locks.request(slot(owner), { mode: 'exclusive' }, run) as Promise<T>;

  function planFrom(state: RealState, kind: Kind, cents: number, xlm: string, mine: string): Plan {
    const to = kind === 'pay' ? state.other : kind === 'finish' ? state.returnTo?.address : undefined;
    const { memo, memoType } = state.returnTo ?? {};
    return { kind, treasury, wallet: mine, cents, xlm, ...(to && { to }), ...(kind === 'finish' && memo && memoType && { memo: { type: memoType, value: memo } }) };
  }

  return {
    state: (owner: string) => inSession(owner, readState),

    /** What it will cost or bring. Nothing is signed or sent. */
    quote: (owner: string, kind: Kind, cents: number) => inSession(owner, async scope => {
      const { xlm } = await ask<Prepared>(scope, '/prepare', { kind, cents });
      return { xlm };
    }),

    /** Sends once. `shown` is what the person saw and agreed to. */
    send: (owner: string, kind: Kind, cents: number, shown: { xlm: string; other: string | null }): Promise<RealOutcome> => oneAtATime(owner, () => inSession(owner, async scope => {
      if (saved(owner)) return { kind: 'refused', reason: 'waiting' };
      try {
        const mine = await (kind === 'open' || kind === 'pay' || kind === 'back' ? wallet(scope, owner, kind === 'open') : null);
        const state = await readState(scope);
        if (kind === 'pay' && state.other !== shown.other) return { kind: 'refused', reason: 'retry' };
        const prepared = { ...await ask<Prepared>(scope, '/prepare', { kind, cents }), kind, cents };
        // The price may have moved since the person looked: by more than 2% they look again.
        if (kind === 'buy' && units(prepared.xlm) * 100n > units(shown.xlm) * 102n) return { kind: 'refused', reason: 'retry' };
        if (kind === 'back' && units(prepared.xlm) * 102n < units(shown.xlm) * 100n) return { kind: 'refused', reason: 'retry' };
        // Rebuilt here from what the person agreed to, so a wrong answer can't get anything else signed.
        const tx = read(network, prepared.envelope, planFrom(state, kind, cents, prepared.xlm, mine?.publicKey() ?? state.wallet ?? ''));
        if (mine) tx.sign(mine);
        const ready = { owner, kind, cents, xlm: prepared.xlm, envelope: tx.toXDR() };
        storage.setItem(slot(owner), JSON.stringify(ready));
        if (storage.getItem(slot(owner)) === null) throw new Error('Storage unavailable');
        scope.assertCurrentOwner();
        return await deliver(scope, owner, ready);
      } catch (error) {
        if (error instanceof RealRefusal) return { kind: 'refused', reason: error.reason };
        // Before it was saved nothing has left. After that, it is asked about again.
        return saved(owner) ? { kind: 'checking' } : { kind: 'not-sent' };
      }
    })),

    /** Asks again about the one whose answer got lost. Null when there is none. */
    resume: (owner: string): Promise<RealOutcome | null> => oneAtATime(owner, () => inSession(owner, async scope => {
      const waiting = saved(owner);
      return waiting ? deliver(scope, owner, waiting) : null;
    })),
  };
}
