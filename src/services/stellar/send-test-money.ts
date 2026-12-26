import { supabase } from '@/integrations/supabase/client';
import { getExchangeRates } from '@/lib/currency/abstractionLayer';
import { readAccount } from '@/lib/stellar/read-account';
import { EnhancedStellarTransaction } from './enhanced-transaction';
import { checkTestPayment, sendTestPayment } from './test-payments';

/** What the person wants to send, in everyday money. */
export interface TestMoneyOrder { ownerId: string; source: string; destination: string; cents: number; currency: 'EUR' | 'USD' }
export interface TestMoneyQuote { kind: 'ready'; amount: string; maxFeeStroops: string; /** In the order's currency. */ fee: number }

export type SendOutcome =
  | { kind: 'arrived'; hash: string }
  /** Known not to have left. It is safe to try again. */
  | { kind: 'not-sent' }
  /** An earlier payment still blocks the wallet, so this one was not sent. */
  | { kind: 'wait' }
  /** Something stopped it and nothing is saved here to check. */
  | { kind: 'stopped' }
  /** May still arrive. Must not be sent again. */
  | { kind: 'checking' };

const inXlm = (stroops: bigint) => `${stroops / 10000000n}.${String(stroops % 10000000n).padStart(7, '0')}`;
function toStroops(amount: string): bigint {
  if (!/^\d{1,12}(\.\d{1,7})?$/.test(amount)) throw new Error('Amount unavailable');
  const [whole, fraction = ''] = amount.split('.');
  return BigInt(whole) * 10000000n + BigInt(fraction.padEnd(7, '0'));
}

/** Today's price and fee, after checking that both accounts can take part. Throws when it can't tell. */
export async function quoteTestMoney({ source, destination, cents, currency }: TestMoneyOrder): Promise<TestMoneyQuote | { kind: 'too-little' } | { kind: 'cannot-receive' }> {
  if (source === destination) return { kind: 'cannot-receive' };
  const reachable = readAccount(destination).then(() => true, reason => {
    if (reason?.response?.status === 404) return false;
    throw reason;
  });
  const [rates, sender, fee, canReceive] = await Promise.all([getExchangeRates(), readAccount(source), new EnhancedStellarTransaction().getFeeQuote(), reachable]);
  if (!canReceive) return { kind: 'cannot-receive' };
  const parts = Math.round(cents * 100000 / rates[currency]);
  if (!Number.isSafeInteger(parts) || parts <= 0) throw new Error('Amount unavailable');
  const stroops = BigInt(parts);
  const native = sender.balances.find(balance => balance.asset_type === 'native');
  if (!native) throw new Error('Balance unavailable');
  // The network keeps half an XLM for each entry of an account, and two for the account itself.
  const locked = BigInt(2 + sender.subentry_count) * 5000000n + toStroops('selling_liabilities' in native ? native.selling_liabilities : '0');
  if (stroops + BigInt(fee.maxFeeStroops) + locked > toStroops(native.balance)) return { kind: 'too-little' };
  return { kind: 'ready', amount: inXlm(stroops), maxFeeStroops: fee.maxFeeStroops, fee: Number(fee.maxFeeXlm) * rates[currency] };
}

/** Send once. Every doubt ends in 'checking' or 'stopped', never in a second payment. */
export async function sendTestMoney(order: TestMoneyOrder, quote: TestMoneyQuote, assertCurrent: () => void, signal: AbortSignal): Promise<SendOutcome> {
  try {
    const result = await sendTestPayment({ ownerId: order.ownerId, source: order.source, destination: order.destination,
      amount: quote.amount, maxFeeStroops: quote.maxFeeStroops }, assertCurrent, signal);
    if (result.status === 'unresolved') return { kind: 'checking' };
    if (result.previous) return { kind: result.status === 'absent' && result.open ? 'wait' : 'not-sent' };
    return result.status === 'confirmed' ? { kind: 'arrived', hash: result.hash } : { kind: 'not-sent' };
  } catch {
    return checkTestMoney(order, quote, assertCurrent, signal);
  }
}

/** Ask again what became of the payment saved in this browser. Never sends. */
export async function checkTestMoney(order: TestMoneyOrder, quote: TestMoneyQuote, assertCurrent: () => void, signal: AbortSignal): Promise<SendOutcome> {
  try {
    const saved = await checkTestPayment(order.ownerId, order.source, assertCurrent, signal);
    if (!saved) return { kind: 'stopped' };
    const { attempt, confirmation } = saved;
    if (confirmation.status === 'unresolved') return { kind: 'checking' };
    if (confirmation.status === 'absent' && confirmation.open) return { kind: 'wait' };
    const same = attempt.destination === order.destination && toStroops(attempt.amount) === toStroops(quote.amount);
    return confirmation.status === 'confirmed' && same ? { kind: 'arrived', hash: confirmation.hash } : { kind: 'not-sent' };
  } catch {
    return { kind: 'checking' };
  }
}

/** Keep who it was for, because the ledger knows no names. A failure only leaves the name out of History. */
export async function rememberRecipient(order: TestMoneyOrder, quote: TestMoneyQuote, hash: string, person: { name: string; country?: string }): Promise<void> {
  try {
    await supabase.from('stellar_transactions').insert({
      user_id: order.ownerId, stellar_tx_hash: hash, transaction_type: 'payment', status: 'completed', completed_at: new Date().toISOString(),
      amount: Number(quote.amount), from_asset: 'XLM', to_asset: 'XLM', fee: Number(quote.maxFeeStroops) / 10000000,
      recipient_name: person.name, recipient_country: person.country ?? null,
    });
  } catch { /* The payment itself is already on the ledger. */ }
}
