import type { Database } from '@/integrations/supabase/types';
import { dateText, t } from '@/lib/language';
import { countryText } from '@/lib/people-text';

export type TransferRow = Database['public']['Tables']['stellar_transactions']['Row'];
export type MoneyCurrency = 'EUR' | 'USD' | 'GBP';
/** What one unit of test money is worth today. A rate of zero means it isn't known. */
export interface MoneyRate { currency: MoneyCurrency; rate: number }
export type TransferState = 'arrived' | 'failed' | 'checking';

const isMoneyCurrency = (value: unknown): value is MoneyCurrency => value === 'EUR' || value === 'USD' || value === 'GBP';

let moneyLocale = 'en-US';
/** Amounts are written the way they are in the person's own country, like "1.240,50 €" in Germany. */
export function setMoneyLocale(locale: string) { moneyLocale = locale; }

const moneyFormat = (currency: MoneyCurrency) => new Intl.NumberFormat(moneyLocale, { style: 'currency', currency, currencyDisplay: 'narrowSymbol' });

export function formatMoney(amount: number, currency: MoneyCurrency): string {
  return moneyFormat(currency).format(amount);
}

/** The same amount in pieces, so the cents can be drawn smaller. */
export function moneyParts(amount: number, currency: MoneyCurrency): { text: string; main: string; cents: string; after: string } {
  const parts = moneyFormat(currency).formatToParts(amount);
  const cut = parts.findIndex(part => part.type === 'decimal');
  const join = (from: number, to?: number) => parts.slice(from, to).map(part => part.value).join('');
  return { text: join(0), main: join(0, cut), cents: join(cut, cut + 2), after: join(cut + 2).trim() };
}

/** What stands between whole money and cents, for the amount keypad. */
export const decimalMark = (): string => new Intl.NumberFormat(moneyLocale).formatToParts(1.5).find(part => part.type === 'decimal')?.value ?? '.';

/** Amount in everyday money. Returns null rather than guess when no recorded amount or live rate exists. */
export function transferMoney(row: TransferRow, today: MoneyRate): { amount: number; currency: MoneyCurrency; approximate: boolean } | null {
  if (typeof row.fiat_amount === 'number' && Number.isFinite(row.fiat_amount) && isMoneyCurrency(row.fiat_currency)) {
    return { amount: row.fiat_amount, currency: row.fiat_currency, approximate: false };
  }
  const amount = Number(row.amount);
  if (!Number.isFinite(amount)) return null;
  if (row.from_asset === 'EURC') return { amount, currency: 'EUR', approximate: false };
  if (row.from_asset === 'USDC') return { amount, currency: 'USD', approximate: false };
  if (row.from_asset === 'XLM' && today.rate > 0) return { amount: amount * today.rate, currency: today.currency, approximate: true };
  return null;
}

export function transferAmountText(row: TransferRow, today: MoneyRate): string {
  const money = transferMoney(row, today);
  if (!money) return t('Amount unavailable');
  const sign = row.transaction_type === 'received' ? '+' : '';
  const amount = `${sign}${formatMoney(money.amount, money.currency)}`;
  return money.approximate ? t('about {amount}', { amount }) : amount;
}

/** Anything not known to have finished is still being checked, never shown as done. */
export function transferState(status: string): TransferState {
  if (status === 'completed') return 'arrived';
  if (status === 'failed') return 'failed';
  return 'checking';
}

export function transferTitle(row: TransferRow): string {
  if (row.transaction_type === 'received') return row.recipient_name || t('Money received');
  if (row.transaction_type === 'sent') return row.recipient_name || t('Money sent');
  if (row.transaction_type === 'funding') return t('Money added');
  return row.recipient_name || t('Transfer');
}

export function transferDetail(row: TransferRow): string {
  const day = dateText(new Date(row.created_at), 'day');
  const state = transferState(row.status);
  if (state === 'failed') return t("Didn't go through, {day}", { day });
  if (state === 'checking') return t('Still checking, {day}', { day });
  if (row.transaction_type === 'received') return t('Received {day}', { day });
  if (row.transaction_type === 'sent') return row.recipient_country ? t('To {country}, {day}', { country: countryText(row.recipient_country) ?? '', day }) : t('Sent {day}', { day });
  return day;
}

export interface TransferMonth { key: string; label: string; rows: TransferRow[]; sent: string | null }

/** Groups newest first. The monthly total appears only when every sent amount is exact and in one currency. */
export function groupByMonth(rows: TransferRow[], today: MoneyRate, now = new Date()): TransferMonth[] {
  const months = new Map<string, TransferRow[]>();
  for (const row of rows) {
    const date = new Date(row.created_at);
    const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
    months.set(key, [...(months.get(key) ?? []), row]);
  }
  return [...months].map(([key, monthRows]) => {
    const date = new Date(monthRows[0].created_at);
    const sent = monthRows.filter(row => row.transaction_type === 'sent' && transferState(row.status) === 'arrived').map(row => transferMoney(row, today));
    const first = sent[0];
    const exact = !!first && sent.every(money => money && !money.approximate && money.currency === first.currency);
    return {
      key, rows: monthRows,
      label: dateText(date, date.getFullYear() === now.getFullYear() ? 'month' : 'month-year'),
      sent: exact && first ? formatMoney(sent.reduce((sum, money) => sum + Math.round((money?.amount ?? 0) * 100), 0) / 100, first.currency) : null,
    };
  });
}

/** What the newest month's sent money went to, largest first. Null unless every amount is exact and in one currency. */
export function sentByPerson(rows: TransferRow[], today: MoneyRate): { currency: MoneyCurrency; total: number; people: { name: string; amount: number }[] } | null {
  const sent = rows.filter(row => row.transaction_type === 'sent' && transferState(row.status) === 'arrived');
  const people = new Map<string, number>();
  let currency: MoneyCurrency | null = null;
  for (const row of sent) {
    const money = transferMoney(row, today);
    if (!money || money.approximate || (currency && money.currency !== currency)) return null;
    currency = money.currency;
    const name = transferTitle(row);
    people.set(name, (people.get(name) ?? 0) + Math.round(money.amount * 100));
  }
  if (!currency) return null;
  const list = [...people].map(([name, cents]) => ({ name, amount: cents / 100 })).sort((a, b) => b.amount - a.amount);
  return { currency, total: [...people.values()].reduce((sum, cents) => sum + cents, 0) / 100, people: list };
}
