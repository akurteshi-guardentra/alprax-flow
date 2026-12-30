import type { FeeBumpTransaction } from '@stellar/stellar-sdk';
import type { Network } from './network';
import { amountOf, euros, units } from './transaction';

const RESERVE = 5_000_000n; // 0.5 XLM for the account's first two and each further entry.

/** Reads Stellar's ledger and hands in signed transactions. Anything unexpected throws. */
export function createLedger(network: Network, fetcher: typeof fetch = fetch) {
  async function request(path: string, init?: RequestInit) {
    const response = await fetcher(network.horizon + path, { ...init, redirect: 'error', signal: AbortSignal.timeout(20_000) });
    const text = await response.text();
    if (text.length > 262_144) throw new Error('Ledger unavailable');
    return { status: response.status, body: JSON.parse(text) };
  }
  const euroQuery = (name: string) => `${name}_asset_type=credit_alphanum${network.code.length > 4 ? 12 : 4}&${name}_asset_code=${network.code}&${name}_asset_issuer=${network.issuer}`;
  const direct = ({ status, body }: { status: number; body: { _embedded?: { records?: ({ path: unknown } & Record<string, unknown>)[] } } }) => {
    if (status !== 200 || !Array.isArray(body?._embedded?.records)) throw new Error('Ledger unavailable');
    return body._embedded.records.find(record => Array.isArray(record.path) && !record.path.length);
  };

  return {
    async account(id: string) {
      const { status, body } = await request(`/accounts/${id}`);
      if (status === 404) return null;
      if (status !== 200 || body?.account_id !== id || !/^\d{1,19}$/.test(body.sequence) || !Array.isArray(body.balances)) throw new Error('Ledger unavailable');
      const line = body.balances.find((b: Record<string, unknown>) => b.asset_code === network.code && b.asset_issuer === network.issuer);
      const native = body.balances.find((b: Record<string, unknown>) => b.asset_type === 'native');
      const entries = 2 + body.subentry_count + (body.num_sponsoring ?? 0) - (body.num_sponsored ?? 0);
      const free = units(native.balance) - units(native.selling_liabilities ?? '0') - BigInt(entries) * RESERVE;
      return { sequence: String(body.sequence), /** XLM that can be spent. */ xlm: free > 0n ? free : 0n,
        /** In the smallest unit, or null when it can't hold or move euros. */
        euros: line && line.is_authorized !== false ? units(line.balance) - units(line.selling_liabilities ?? '0') : null };
    },

    /** Null when the ledger doesn't know it, which proves nothing. */
    async find(hash: string): Promise<{ successful: boolean; ledger: number } | null> {
      const { status, body } = await request(`/transactions/${hash}`);
      if (status === 404) return null;
      if (status !== 200 || body?.hash !== hash || typeof body.successful !== 'boolean' || !Number.isSafeInteger(body.ledger)) throw new Error('Ledger unavailable');
      return { successful: body.successful, ledger: body.ledger };
    },

    /** Whatever this answers, only find() tells what happened. */
    async submit(tx: FeeBumpTransaction): Promise<void> {
      try {
        await request('/transactions', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: `tx=${encodeURIComponent(tx.toXDR())}` });
      } catch { /* It may have arrived all the same. */ }
    },

    async latest(): Promise<{ sequence: number; closedAt: number }> {
      const { status, body } = await request('/ledgers?order=desc&limit=1');
      const record = body?._embedded?.records?.[0], closedAt = Date.parse(record?.closed_at) / 1000;
      if (status !== 200 || !Number.isSafeInteger(record?.sequence) || !Number.isFinite(closedAt)) throw new Error('Ledger unavailable');
      return { sequence: record.sequence, closedAt };
    },

    /** What these euros cost and bring in XLM right now, or null without a fair market:
     * when buying and selling them back at once would lose more than 5%. */
    async price(cents: number): Promise<{ cost: bigint; brings: bigint } | null> {
      const [buying, selling] = (await Promise.all([
        request(`/paths/strict-receive?source_assets=native&destination_amount=${euros(cents)}&${euroQuery('destination')}`),
        request(`/paths/strict-send?destination_assets=native&source_amount=${euros(cents)}&${euroQuery('source')}`),
      ])).map(direct);
      if (!buying || !selling) return null;
      const cost = units(String(buying.source_amount)), brings = units(String(selling.destination_amount));
      return brings > 0n && brings * 100n >= cost * 95n ? { cost, brings } : null;
    },
  };
}
export type Ledger = ReturnType<typeof createLedger>;
/** A little room for the price to move between looking and trading: 1%. */
export const atMost = (cost: bigint) => amountOf(cost * 101n / 100n);
export const atLeast = (brings: bigint) => amountOf(brings * 99n / 100n);
