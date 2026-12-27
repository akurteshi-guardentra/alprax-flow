import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { groupByMonth, sentByPerson, transferAmountText, transferState, type TransferRow } from '@/lib/transfer-display';

const state = vi.hoisted(() => ({
  account: null as { balance: number; currency: string } | null, accountError: null as Error | null,
  transactions: [] as unknown[], historyError: null as Error | null, fiatRates: { EUR: 0, USD: 0, GBP: 0 },
}));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'owner', user_metadata: { first_name: 'Ana' } } }) }));
vi.mock('@/hooks/useUserAccount', () => ({ useUserAccount: () => ({ account: state.account, isLoading: false, error: state.accountError, refreshAccount: vi.fn() }) }));
vi.mock('@/hooks/useFavoriteRecipients', () => ({ useFavoriteRecipients: () => ({ recipients: [] }) }));
vi.mock('@/hooks/useTransactionHistory', () => ({ useTransactionHistory: () => ({ transactions: state.transactions, isLoading: false, error: state.historyError, retry: vi.fn(), fiatRates: state.fiatRates }) }));
import { HomeScreen } from '@/components/app/HomeScreen';
import History from '@/pages/History';
import Receipt from '@/pages/Receipt';

const row = (values: Partial<TransferRow>) => ({
  id: 'one', amount: '10', from_asset: 'XLM', fiat_amount: 100, fiat_currency: 'EUR', status: 'completed', transaction_type: 'sent',
  recipient_name: 'Drita Krasniqi', recipient_country: 'Kosovo', created_at: '2026-12-10T10:00:00Z', confirmation_id: null, ...values,
}) as TransferRow;
const eur = (rate: number) => ({ currency: 'EUR' as const, rate });
const receipt = (id = 'one') => render(<MemoryRouter initialEntries={[`/history/${id}`]}><Routes><Route path="/history/:id" element={<Receipt />} /></Routes></MemoryRouter>);

beforeEach(() => { Object.assign(state, { account: null, accountError: null, transactions: [], historyError: null, fiatRates: { EUR: 0, USD: 0, GBP: 0 } }); });
afterEach(cleanup);

it('never shows a zero balance when the balance is unknown or the account is not set up', () => {
  const setUp = vi.fn();
  state.accountError = new Error('offline');
  const view = render(<HomeScreen onSetUp={setUp} />, { wrapper: MemoryRouter });
  expect(screen.getByRole('alert')).toHaveTextContent("We can't show your balance right now.");
  state.accountError = null; view.rerender(<HomeScreen onSetUp={setUp} />);
  fireEvent.click(screen.getByRole('button', { name: 'Finish setting up' }));
  expect(setUp).toHaveBeenCalledOnce();
  expect(screen.queryByText(/0\.00/)).not.toBeInTheDocument();
  state.account = { balance: 12.5, currency: 'EUR' }; view.rerender(<HomeScreen onSetUp={setUp} />);
  expect(screen.getByText('€12.50')).toBeInTheDocument();
  expect(screen.getByText(/Test money with no real value/)).toBeInTheDocument();
});

it('says an amount is unavailable instead of guessing', () => {
  const unpriced = { fiat_amount: null, fiat_currency: null };
  expect(transferAmountText(row(unpriced), eur(0))).toBe('Amount unavailable');
  expect(transferAmountText(row(unpriced), eur(0.25))).toBe('about €2.50');
  expect(transferAmountText(row({ ...unpriced, from_asset: 'ABC' }), eur(0.25))).toBe('Amount unavailable');
  expect(transferAmountText(row({ transaction_type: 'received' }), eur(0))).toBe('+€100.00');
});

it('shows amounts in the currency of the balance, on the receipt and in both lists', () => {
  state.transactions = [row({ fiat_amount: null, fiat_currency: null })];
  state.fiatRates = { EUR: 0.17, USD: 0.2, GBP: 0.15 };
  for (const [currency, text] of [['USD', '$2.00'], ['EUR', '€1.70'], ['GBP', '£1.50']]) {
    state.account = { balance: 5, currency };
    receipt(); expect(screen.getByText(text)).toBeInTheDocument(); cleanup();
    render(<History />, { wrapper: MemoryRouter }); expect(screen.getByText(`about ${text}`)).toBeInTheDocument(); cleanup();
    render(<HomeScreen onSetUp={vi.fn()} />, { wrapper: MemoryRouter }); expect(screen.getByText(`about ${text}`)).toBeInTheDocument(); cleanup();
  }
  state.fiatRates = { EUR: 0.17, USD: 0, GBP: 0 }; state.account = { balance: 5, currency: 'USD' };
  receipt(); expect(screen.getByText('Amount unavailable')).toBeInTheDocument();
});

it('totals a month only from exact, finished transfers in one currency', () => {
  const now = new Date('2026-12-24T12:00:00Z');
  const total = (...rows: TransferRow[]) => groupByMonth(rows, eur(0.25), now)[0].sent;
  expect(total(row({ fiat_amount: 0.1 }), row({ fiat_amount: 0.2 }), row({ fiat_amount: 50, status: 'failed' }))).toBe('€0.30');
  expect(total(row({}), row({ fiat_currency: 'USD' }))).toBeNull();
  expect(total(row({}), row({ fiat_amount: null, fiat_currency: null }))).toBeNull();
});

it('treats every unconfirmed status as still checking and warns against sending twice', () => {
  for (const status of ['pending', 'processing', 'something-new']) expect(transferState(status)).toBe('checking');
  state.transactions = [row({ status: 'pending' })];
  receipt();
  expect(screen.getByText("We're still checking")).toBeInTheDocument();
  expect(screen.getByRole('status')).toHaveTextContent("Please don't send it again");
  expect(screen.queryByText('Arrived')).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Share receipt' })).not.toBeInTheDocument();
});

it('shows arrived, failed and missing transfers for what they are', () => {
  state.transactions = [row({}), row({ id: 'two', status: 'failed' }), row({ id: 'three', transaction_type: 'payment' })];
  receipt(); expect(screen.getByText('Drita has your money')).toBeInTheDocument(); expect(screen.getByText('Arrived')).toBeInTheDocument(); cleanup();
  receipt('two'); expect(screen.getByText("This didn't go through")).toBeInTheDocument(); expect(screen.queryByText('Arrived')).not.toBeInTheDocument(); cleanup();
  receipt('three'); expect(screen.queryByText(/has your money|You got money/)).not.toBeInTheDocument(); cleanup();
  receipt('nope'); expect(screen.getByText("We couldn't find this transfer in your history.")).toBeInTheDocument();
});

it('filters history and links each row to its receipt', () => {
  state.transactions = [row({}), row({ id: 'two', transaction_type: 'received', recipient_name: 'Besnik Berisha' })];
  render(<History />, { wrapper: MemoryRouter });
  expect(screen.getAllByRole('link')).toHaveLength(2);
  fireEvent.click(screen.getByRole('button', { name: 'Received' }));
  expect(screen.getAllByRole('link')).toHaveLength(1);
  expect(screen.getByRole('link', { name: /Besnik Berisha/ })).toHaveAttribute('href', '/history/two');
});

it('adds up who got money this month only when every amount is exact', () => {
  const rows = [row({}), row({ id: 'two', fiat_amount: 50.1 }), row({ id: 'three', recipient_name: 'Besnik Berisha', fiat_amount: 200 }), row({ id: 'four', status: 'failed', fiat_amount: 999 }), row({ id: 'five', transaction_type: 'received', fiat_amount: 999 })];
  expect(sentByPerson(rows, eur(0))).toEqual({ currency: 'EUR', total: 350.1, people: [{ name: 'Besnik Berisha', amount: 200 }, { name: 'Drita Krasniqi', amount: 150.1 }] });
  expect(sentByPerson([...rows, row({ id: 'six', fiat_currency: 'USD' })], eur(0))).toBeNull();
  expect(sentByPerson([...rows, row({ id: 'seven', fiat_amount: null, fiat_currency: null })], eur(0.1))).toBeNull();
});
