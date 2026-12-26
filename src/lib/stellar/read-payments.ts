import type { Database } from '@/integrations/supabase/types';

type Row = Database['public']['Tables']['stellar_transactions']['Row'];
/** Testnet only, like ./read-account. */
const ACCOUNTS = 'https://horizon-testnet.stellar.org/accounts/';
const PATIENCE = 20_000;
const LIMIT = 200;

type Operation = {
  id: string; type: string; created_at: string; transaction_hash: string; transaction_successful: boolean;
  asset_type?: string; asset_code?: string; amount?: string; from?: string; to?: string;
  starting_balance?: string; funder?: string; account?: string;
};

/** The newest payments of one account, from the ledger. An account that is not there yet has none. */
export async function readPayments(publicKey: string, ownerId: string): Promise<Row[]> {
  const response = await fetch(`${ACCOUNTS}${encodeURIComponent(publicKey)}/payments?order=desc&limit=${LIMIT}`,
    { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(PATIENCE) });
  if (response.status === 404) return [];
  if (!response.ok) throw new Error('Payments unavailable');
  const records: unknown = (await response.json())?._embedded?.records;
  if (!Array.isArray(records)) throw new Error('Payments unavailable');
  return (records as Operation[]).flatMap(operation => {
    const opening = operation.type === 'create_account';
    if (!opening && operation.type !== 'payment') return [];
    const from = opening ? operation.funder : operation.from;
    const to = opening ? operation.account : operation.to;
    const amount = Number(opening ? operation.starting_balance : operation.amount);
    if ((from !== publicKey && to !== publicKey) || !Number.isFinite(amount) || amount <= 0
      || !operation.id || !operation.transaction_hash || Number.isNaN(Date.parse(operation.created_at))) throw new Error('Payments unavailable');
    const asset = opening || operation.asset_type === 'native' ? 'XLM' : operation.asset_code ?? 'unknown';
    return [{
      id: operation.id, user_id: ownerId, stellar_tx_hash: operation.transaction_hash, created_at: operation.created_at,
      completed_at: operation.created_at, amount, from_asset: asset, to_asset: asset, fee: 0,
      status: operation.transaction_successful ? 'completed' : 'failed',
      transaction_type: from === publicKey ? 'sent' : opening ? 'funding' : 'received',
      confirmation_id: operation.transaction_hash.slice(0, 8), error_message: null, exchange_rate_at_time: null, fees_saved: null, fiat_amount: null,
      fiat_currency: null, memo: null, recipient_country: null, recipient_name: null, transfer_category: null, transfer_purpose: null,
    }];
  });
}
