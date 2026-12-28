import type { Horizon } from '@stellar/stellar-sdk';

/** Testnet only, like ./config, which also loads the whole Stellar SDK. */
const ACCOUNTS = 'https://horizon-testnet.stellar.org/accounts/';
const PATIENCE = 20_000;

export type LedgerAccount = Pick<Horizon.HorizonApi.AccountResponse,
  'id' | 'account_id' | 'sequence' | 'subentry_count' | 'balances' | 'signers' | 'flags' | 'thresholds'>;

/**
 * Read an account from the ledger with one plain request, so a balance can show before the SDK is needed.
 * Rejects like the SDK does: `response.status` is 404 only when the account is not on the ledger.
 */
export async function readAccount(publicKey: string): Promise<LedgerAccount> {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), PATIENCE);
  try {
    const response = await fetch(ACCOUNTS + encodeURIComponent(publicKey), { headers: { Accept: 'application/json' }, signal: stop.signal });
    if (!response.ok) throw Object.assign(new Error('Account unavailable'), { response: { status: response.status } });
    const account: LedgerAccount | null = await response.json();
    if (account?.account_id !== publicKey || !Array.isArray(account.balances)) throw new Error('Account unavailable');
    return account;
  } finally {
    clearTimeout(timer);
  }
}
