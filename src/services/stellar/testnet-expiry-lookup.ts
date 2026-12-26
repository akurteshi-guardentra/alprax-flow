import { StrKey } from '@stellar/stellar-sdk';

const horizon = 'https://horizon-testnet.stellar.org';
const maxBytes = 131072;
const deadlineMs = 10000;
/** Horizon runs several replicas. Require this much more closed-ledger time than
 * the payment's deadline, so a replica that lags a little can't mislead us. */
const marginSeconds = 60;

type Intent = { source: string; sourceSequence: string; maxTime: string };

/** Proves that a payment can never be applied, or returns null.
 *
 * Not finding a transaction proves nothing. This needs both facts:
 * 1. a ledger closed after the payment's max time, so no later ledger may include it
 * 2. the source account has not used the payment's sequence number, so no earlier
 *    ledger included it. History pruning can't affect this.
 * The ledger is read first; the account state is then at least as recent.
 */
export function createTestnetExpiryLookup(fetcher: typeof fetch = fetch) {
  return async ({ source, sourceSequence, maxTime }: Intent): Promise<number | null> => {
    const signal = AbortSignal.timeout(deadlineMs);
    const read = async (path: string) => {
      const response = await fetcher(horizon + path, { method: 'GET', redirect: 'error', credentials: 'omit',
        cache: 'no-store', headers: { Accept: 'application/json' }, signal });
      const text = await response.text();
      if (response.status !== 200 || text.length > maxBytes) throw new Error('Testnet unavailable');
      return JSON.parse(text);
    };
    try {
      if (!StrKey.isValidEd25519PublicKey(source) || !/^[1-9]\d{0,18}$/.test(sourceSequence)
        || !/^[1-9]\d{0,18}$/.test(maxTime)) return null;
      const page = await read('/ledgers?order=desc&limit=1');
      const ledger = page?._embedded?.records?.[0];
      const closed = Date.parse(ledger?.closed_at) / 1000;
      if (!Number.isSafeInteger(ledger?.sequence) || ledger.sequence <= 0 || !Number.isFinite(closed)
        || closed <= Number(maxTime) + marginSeconds) return null;
      const account = await read(`/accounts/${source}`);
      if (account?.account_id !== source || typeof account.sequence !== 'string' || !/^\d{1,19}$/.test(account.sequence)
        || BigInt(account.sequence) >= BigInt(sourceSequence)) return null;
      return ledger.sequence;
    } catch { return null; }
  };
}
