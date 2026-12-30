import { supabase } from '@/integrations/supabase/client';
import { browserEuros, type EuroOutcome } from '@/services/stellar/euro-client';
import { euroIssuer } from '@/services/stellar/euro-config';

/** What the person wants to send. */
export interface EuroOrder { ownerId: string; source: string; destination: string; cents: number; /** Pays this bill, to Alprax's own account. */ bill?: string }
export type EarlierPayment = { cents: number; to: 'same-person' | 'someone-else' | 'bill' };
export type EuroQuote =
  /** `arrived` is an earlier payment whose answer never reached this browser. Told only once. */
  | { kind: 'ready'; arrived?: EarlierPayment }
  | { kind: 'too-little' }
  | { kind: 'cannot-receive' }
  /** `cents` is the most they can send, where a limit is the reason. */
  | { kind: 'refused'; reason: string; cents?: number };

export type SendOutcome = EuroOutcome | /** Something stopped it and nothing is saved here to check. */ { kind: 'stopped' };

const amountOf = (cents: number) => `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, '0')}`;

/** Whether this payment can go now. Throws when it can't tell. The server decides again when it is sent. */
export async function quoteEuros({ ownerId, source, destination, cents, bill }: EuroOrder, signal?: AbortSignal): Promise<EuroQuote> {
  if (source === destination) return { kind: 'cannot-receive' };
  const euros = browserEuros();
  const [limits, sender, receiver] = await Promise.all([euros.limits(ownerId), euros.readAccount(source), bill ? null : euros.readAccount(destination)]);
  if (limits.block) return { kind: 'refused', reason: limits.block };
  if (!sender) return { kind: 'refused', reason: 'not-open' };
  if (!bill && !receiver) return { kind: 'cannot-receive' };
  if (sender.euros < BigInt(cents) * 100_000n) return { kind: 'too-little' };
  if (cents > limits.paymentCents) return { kind: 'refused', reason: 'payment-limit', cents: limits.paymentCents };
  if (cents > limits.leftCents) return { kind: 'refused', reason: 'day-limit', cents: limits.leftCents };
  // Settled before they slide: otherwise a new payment like the saved one would only show the old receipt.
  // Last, because it forgets the saved payment: after any other answer the next try must still find it.
  const saved = await euros.check(ownerId, source, signal);
  if (saved?.outcome.kind === 'checking') return { kind: 'refused', reason: 'waiting' };
  if (saved?.outcome.kind !== 'arrived') return { kind: 'ready' };
  return { kind: 'ready', arrived: { cents: Math.round(Number(saved.attempt.amount) * 100), 
    to: saved.attempt.destination === euroIssuer ? 'bill' : saved.attempt.destination === destination ? 'same-person' : 'someone-else' } };
}

/** Sends once. Every doubt ends in 'checking', never in a second payment. */
export async function sendEuros({ ownerId, source, destination, cents, bill }: EuroOrder, assertCurrent: () => void, signal: AbortSignal): Promise<SendOutcome> {
  try {
    return await browserEuros().pay({ ownerId, source, destination, amount: amountOf(cents), ...(bill && { bill }) }, assertCurrent, signal);
  } catch {
    return checkEuros({ ownerId, source, destination, cents }, signal);
  }
}

/** Asks again what became of the payment saved in this browser. Never sends. */
export async function checkEuros({ ownerId, source, destination, cents }: EuroOrder, signal: AbortSignal): Promise<SendOutcome> {
  try {
    const saved = await browserEuros().check(ownerId, source, signal);
    // Another tab may have settled it, so this can't tell whether it left.
    if (!saved) return { kind: 'stopped' };
    // An older payment to someone else must not look like this one.
    const same = saved.attempt.destination === destination && saved.attempt.amount === amountOf(cents);
    return saved.outcome.kind === 'arrived' && !same ? { kind: 'not-sent' } : saved.outcome;
  } catch {
    return { kind: 'checking' };
  }
}

/** Keeps who it was for, because the ledger knows no names. A failure only leaves the name out of History. */
export async function rememberRecipient(order: EuroOrder, hash: string, person: { name: string; country?: string }): Promise<void> {
  try {
    await supabase.from('stellar_transactions').insert({
      user_id: order.ownerId, stellar_tx_hash: hash, transaction_type: 'payment', status: 'completed', completed_at: new Date().toISOString(),
      amount: order.cents / 100, from_asset: 'EUR', to_asset: 'EUR', fee: 0,
      recipient_name: person.name, recipient_country: person.country ?? null,
    });
  } catch { /* The payment itself is already on the ledger. */ }
}
