import type { Database } from '@/integrations/supabase/types';

export type TransferRow = Database['public']['Tables']['stellar_transactions']['Row'];
export type MoneyCurrency = 'EUR' | 'USD' | 'GBP';
export type TransferState = 'arrived' | 'failed' | 'checking';

const isMoneyCurrency = (value: unknown): value is MoneyCurrency => value === 'EUR' || value === 'USD' || value === 'GBP';

export function formatMoney(amount: number, currency: MoneyCurrency): string {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(amount);
}

/** Amount in everyday money. Returns null rather than guess when no recorded amount or live rate exists. */
export function transferMoney(row: TransferRow, eurRate: number): { amount: number; currency: MoneyCurrency; approximate: boolean } | null {
  if (typeof row.fiat_amount === 'number' && Number.isFinite(row.fiat_amount) && isMoneyCurrency(row.fiat_currency)) {
    return { amount: row.fiat_amount, currency: row.fiat_currency, approximate: false };
  }
  const amount = Number(row.amount);
  if (!Number.isFinite(amount)) return null;
  if (row.from_asset === 'EURC') return { amount, currency: 'EUR', approximate: false };
  if (row.from_asset === 'USDC') return { amount, currency: 'USD', approximate: false };
  if (row.from_asset === 'XLM' && eurRate > 0) return { amount: amount * eurRate, currency: 'EUR', approximate: true };
  return null;
}

export function transferAmountText(row: TransferRow, eurRate: number): string {
  const money = transferMoney(row, eurRate);
  if (!money) return 'Amount unavailable';
  const sign = row.transaction_type === 'received' ? '+' : '';
  return `${money.approximate ? 'about ' : ''}${sign}${formatMoney(money.amount, money.currency)}`;
}

/** Anything not known to have finished is still being checked, never shown as done. */
export function transferState(status: string): TransferState {
  if (status === 'completed') return 'arrived';
  if (status === 'failed') return 'failed';
  return 'checking';
}

export function transferTitle(row: TransferRow): string {
  if (row.transaction_type === 'received') return row.recipient_name || 'Money received';
  if (row.transaction_type === 'sent') return row.recipient_name || 'Money sent';
  if (row.transaction_type === 'funding') return 'Money added';
  return row.recipient_name || 'Transfer';
}

export function transferDetail(row: TransferRow): string {
  const day = new Date(row.created_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  const state = transferState(row.status);
  if (state === 'failed') return `Didn't go through, ${day}`;
  if (state === 'checking') return `Still checking, ${day}`;
  if (row.transaction_type === 'received') return `Received ${day}`;
  if (row.transaction_type === 'sent') return row.recipient_country ? `To ${row.recipient_country}, ${day}` : `Sent ${day}`;
  return day;
}

export interface TransferMonth { key: string; label: string; rows: TransferRow[]; sent: string | null }

/** Groups newest first. The monthly total appears only when every sent amount is exact and in one currency. */
export function groupByMonth(rows: TransferRow[], eurRate: number, now = new Date()): TransferMonth[] {
  const months = new Map<string, TransferRow[]>();
  for (const row of rows) {
    const date = new Date(row.created_at);
    const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
    months.set(key, [...(months.get(key) ?? []), row]);
  }
  return [...months].map(([key, monthRows]) => {
    const date = new Date(monthRows[0].created_at);
    const sent = monthRows.filter(row => row.transaction_type === 'sent' && transferState(row.status) === 'arrived').map(row => transferMoney(row, eurRate));
    const first = sent[0];
    const exact = !!first && sent.every(money => money && !money.approximate && money.currency === first.currency);
    return {
      key, rows: monthRows,
      label: date.toLocaleDateString('en-GB', { month: 'long', ...(date.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }) }),
      sent: exact && first ? formatMoney(sent.reduce((sum, money) => sum + Math.round((money?.amount ?? 0) * 100), 0) / 100, first.currency) : null,
    };
  });
}
