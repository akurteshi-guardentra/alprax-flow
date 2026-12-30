import type { Database } from '@/integrations/supabase/types';

type Row = Database['public']['Tables']['stellar_transactions']['Row'];
import { euroIssuer } from '@/services/stellar/euro-config';

/** Testnet only, like ./read-account. */
const ACCOUNTS = 'https://horizon-testnet.stellar.org/accounts/';
const PATIENCE = 20_000;
const LIMIT = 200;

type Operation = {
  id: string; type: string; created_at: string; transaction_hash: string; transaction_successful: boolean;
  asset_type?: string; asset_code?: string; asset_issuer?: string; amount?: string; from?: string; to?: string;
  /** Alprax pays the fee, so the payment itself is inside another transaction. */
  transaction?: { inner_transaction?: { hash?: string } };
};

/** The newest euro payments of one account, from the ledger. An account that is not there yet has none. */
export async function readPayments(publicKey: string, ownerId: string): Promise<Row[]> {
  const response = await fetch(`${ACCOUNTS}${encodeURIComponent(publicKey)}/payments?order=desc&limit=${LIMIT}&join=transactions`,
    { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(PATIENCE) });
  if (response.status === 404) return [];
  if (!response.ok) throw new Error('Payments unavailable');
  const records: unknown = (await response.json())?._embedded?.records;
  if (!Array.isArray(records)) throw new Error('Payments unavailable');
  return (records as Operation[]).flatMap(operation => {
    // Anyone can send other tokens to an account. Only our own euros are money here.
    if (operation.type !== 'payment' || operation.asset_code !== 'EUR' || operation.asset_issuer !== euroIssuer) return [];
    const { from, to } = operation;
    const amount = Number(operation.amount);
    const hash = operation.transaction?.inner_transaction?.hash ?? operation.transaction_hash;
    if ((from !== publicKey && to !== publicKey) || !Number.isFinite(amount) || amount <= 0
      || !operation.id || !hash || Number.isNaN(Date.parse(operation.created_at))) throw new Error('Payments unavailable');
    return [{
      id: operation.id, user_id: ownerId, stellar_tx_hash: hash, created_at: operation.created_at,
      completed_at: operation.created_at, amount, from_asset: 'EUR', to_asset: 'EUR', fee: 0,
      status: operation.transaction_successful ? 'completed' : 'failed',
      // Money goes to Alprax's own account only for a bill.
      transaction_type: from === publicKey ? (to === euroIssuer ? 'bill' : 'sent') : from === euroIssuer ? 'funding' : 'received',
      confirmation_id: hash.slice(0, 8), error_message: null, exchange_rate_at_time: null, fees_saved: null, fiat_amount: null,
      fiat_currency: null, memo: null, recipient_country: null, recipient_name: null, transfer_category: null, transfer_purpose: null,
    }];
  });
}
