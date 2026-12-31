/** What a company is owed for one customer and one month. */
export type Bill = { /** A short name, like "Arta B." */ holder: string; /** "2026-11" */ period: string; /** "2026-12-20" */ due: string; cents: number };
export type BillOrder = { /** Our own number for this payment. */ reference: string; company: string; code: string; period: string; cents: number; paidAt: Date | null };

/**
 * The one place where a real bill collector gets connected, once there is an
 * agreement. Everything else in the app stays as it is.
 */
export type BillCollector = {
  lookUp(company: string, code: string): Promise<Bill | 'unknown' | 'nothing-due'>;
  /** Hands over the money. Must be safe to repeat: the same reference is paid once,
   * and always gets the same final answer. 'waiting' means ask again later. */
  settle(order: BillOrder): Promise<{ status: 'confirmed'; receipt: string } | { status: 'waiting' } | { status: 'refused' }>;
};

/** Example numbers start with 123, like 12345 or DPR12345. Real ones are private,
 * so neither the app nor the server takes any other number during the test.
 * Goes away together with the made-up bills. */
export const isExampleNumber = (code: string) => /^[A-Z]{0,3}123/.test(code.toUpperCase().replace(/[^A-Z0-9]/g, ''));

/** Made-up bills. The end of the customer number decides what happens, so that
 * every case can be tried: see BILL_TEST_CODES in lib/bills.ts for the list. */
export function createTestCollector(now: () => Date = () => new Date()): BillCollector {
  const holders = ['Arta B.', 'Blerim H.', 'Jovana S.', 'Emre T.', 'Vlora K.', 'Marko P.'];
  const number = (text: string) => [...text].reduce((sum, letter) => (sum * 31 + letter.charCodeAt(0)) % 1_000_003, 7);
  const day = (date: Date) => date.toISOString().slice(0, 10);
  return {
    async lookUp(company, code) {
      if (!isExampleNumber(code) || code.endsWith('00')) return 'unknown';
      if (code.endsWith('11')) return 'nothing-due';
      const today = now(), seed = number(company + code);
      const month = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - 1, 1));
      const due = new Date(today.getTime() + (code.endsWith('22') ? -9 : 12) * 86_400_000);
      return { holder: holders[number(code) % holders.length], period: day(month).slice(0, 7), due: day(due), cents: 900 + seed % 5200 };
    },
    async settle({ reference, code, paidAt }) {
      if (code.endsWith('33')) return { status: 'refused' };
      if (code.endsWith('44') && (!paidAt || now().getTime() - paidAt.getTime() < 60_000)) return { status: 'waiting' };
      return { status: 'confirmed', receipt: `TEST-${reference.slice(0, 8).toUpperCase()}` };
    },
  };
}
