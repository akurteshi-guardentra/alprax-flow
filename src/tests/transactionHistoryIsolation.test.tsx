import { StrictMode, type ReactNode } from 'react';
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
const m = vi.hoisted(() => ({ payments: vi.fn(), auth: { user: { id: 'A' } as { id: string } | null, loading: false }, accountKey: 'key-A',
  getUser: vi.fn(), from: vi.fn(), account: vi.fn(), history: vi.fn(), senders: vi.fn(), filters: [] as Array<{ table: string; key: string; value: string }> }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => m.auth }));
vi.mock('@/hooks/useStellarAccount', () => ({ useStellarAccount: () => ({ publicKey: m.accountKey }) }));
vi.mock('@/hooks/useFiatQuote', () => ({ useFiatQuote: () => ({ fiatRate: 1.2, defaultFiat: 'USD' }) }));
vi.mock('@/hooks/useTransactionSubmission', () => { throw new Error('History must not load submission'); });
vi.mock('@/integrations/supabase/client', () => ({ supabase: { auth: { getUser: m.getUser }, from: m.from, rpc: (name: string) => ({ abortSignal: () => m.senders(name) }) } }));
vi.mock('sonner', () => ({ toast: { info: vi.fn(), error: vi.fn() } }));
vi.mock('@/lib/stellar/read-payments', () => ({ readPayments: m.payments }));
import { getEnhancedTransactionHistory } from '@/services/stellar/history';
import { useTransactionHistory } from '@/hooks/useTransactionHistory';
import { TransactionStatus } from '@/components/financial/TransactionStatus';
let client: QueryClient;
const wrapper = ({ children }: { children: ReactNode }) => <StrictMode><QueryClientProvider client={client}>{children}</QueryClientProvider></StrictMode>;
const row = (owner: string) => ({ id: `${owner}-row`, user_id: owner, amount: 12, transaction_type: 'sent', from_asset: 'EUR', status: null, created_at: '2026-01-01' });
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { promise, resolve }; }
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: false, addListener: vi.fn(), removeListener: vi.fn() })));
  m.auth.user = { id: 'A' }; m.auth.loading = false; m.accountKey = 'key-A'; m.filters = [];
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  m.payments.mockResolvedValue([]);
  m.senders.mockResolvedValue({ data: [], error: null });
  m.getUser.mockImplementation(async () => ({ data: { user: m.auth.user }, error: null }));
  m.account.mockImplementation(async (owner: string, key: string) => ({ data: { user_id: owner, public_key: key }, error: null }));
  m.history.mockImplementation(async (owner: string) => ({ data: [row(owner)], error: null }));
  m.from.mockImplementation((table: string) => {
    let owner = ''; let publicKey = '';
    const chain = { select: () => chain,
      eq: (key: string, value: string) => { m.filters.push({ table, key, value }); if (key === 'user_id') owner = value; if (key === 'public_key') publicKey = value; return chain; },
      maybeSingle: () => m.account(owner, publicKey), order: () => m.history(owner) };
    return chain;
  });
});
afterEach(() => { cleanup(); client.clear(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it('verifies account membership and filters owner-wide history without inventing account attribution', async () => {
  expect(await getEnhancedTransactionHistory('key-A', 'A')).toEqual([row('A')]);
  expect(m.filters).toEqual([
    { table: 'stellar_accounts', key: 'user_id', value: 'A' }, { table: 'stellar_accounts', key: 'public_key', value: 'key-A' },
    { table: 'stellar_transactions', key: 'user_id', value: 'A' },
  ]);
});
it('preserves direct callers using the verified current owner and genuine empty history', async () => {
  m.history.mockResolvedValue({ data: [], error: null });
  expect(await getEnhancedTransactionHistory('key-A')).toEqual([]);
});
it.each(['mismatch', 'error', 'missing'])('rejects %s authentication before database reads', async mode => {
  m.getUser.mockResolvedValue({ data: { user: mode === 'missing' ? null : { id: 'B' } }, error: mode === 'error' ? new Error('private') : null });
  await expect(getEnhancedTransactionHistory('key-A', 'A')).rejects.toThrow(/^Unable to load transaction history$/);
  expect(m.from).not.toHaveBeenCalled();
});
it.each(['missing', 'owner', 'key', 'error'])('rejects %s account mapping before transaction reads', async mode => {
  m.account.mockResolvedValue({ data: mode === 'missing' ? null : { user_id: mode === 'owner' ? 'B' : 'A', public_key: mode === 'key' ? 'wrong' : 'key-A' }, error: mode === 'error' ? new Error('private') : null });
  await expect(getEnhancedTransactionHistory('key-A', 'A')).rejects.toThrow('Unable to load transaction history');
  expect(m.history).not.toHaveBeenCalled();
});
it.each(['error', 'foreign', 'missing'])('rejects %s history results rather than reporting empty success', async mode => {
  m.history.mockResolvedValue({ data: mode === 'missing' ? null : [row(mode === 'foreign' ? 'B' : 'A')], error: mode === 'error' ? new Error('private') : null });
  await expect(getEnhancedTransactionHistory('key-A', 'A')).rejects.toThrow(/^Unable to load transaction history$/);
});
it('shows ledger payments, and a saved row adds only the name and country', async () => {
  const saved = { ...row('A'), stellar_tx_hash: 'h1', amount: 999, status: 'completed', recipient_name: 'Drita', recipient_country: 'Kosovo' };
  m.history.mockResolvedValue({ data: [saved], error: null });
  m.payments.mockResolvedValue([{ id: '7', stellar_tx_hash: 'h1', amount: 1.5, status: 'failed', created_at: '2026-01-02' }, { id: '8', stellar_tx_hash: 'h2', amount: 2, created_at: '2026-01-03' }]);
  expect(await getEnhancedTransactionHistory('key-A', 'A')).toMatchObject([{ id: '8', amount: 2 },
    { id: 'A-row', amount: 1.5, status: 'failed', recipient_name: 'Drita', recipient_country: 'Kosovo' }]);
  m.payments.mockRejectedValue(new Error('offline'));
  await expect(getEnhancedTransactionHistory('key-A', 'A')).rejects.toThrow('Unable to load transaction history');
});
it('names who sent received money, and shows the payment without a name when there is none', async () => {
  const payment = (hash: string, type: string) => ({ id: hash, stellar_tx_hash: hash, transaction_type: type, amount: 1, created_at: '2026-01-02' });
  m.history.mockResolvedValue({ data: [], error: null });
  m.payments.mockResolvedValue([payment('h1', 'received'), payment('h2', 'received'), payment('h3', 'sent')]);
  m.senders.mockResolvedValue({ data: [{ hash: 'h1', person: 'Lena H.' }, { hash: 'h3', person: 'Not a sender' }], error: null });
  const names = async () => (await getEnhancedTransactionHistory('key-A', 'A')).map(row => row.recipient_name ?? null);
  expect(await names()).toEqual(['Lena H.', null, null]);
  expect(m.senders).toHaveBeenCalledWith('my_payment_senders');
  m.senders.mockResolvedValue({ data: null, error: new Error('missing') });
  expect(await names()).toEqual([null, null, null]);
  m.senders.mockRejectedValue(new Error('too slow'));
  expect(await names()).toEqual([null, null, null]);
});
it('rejects an empty account key before auth or database reads', async () => {
  await expect(getEnhancedTransactionHistory('')).rejects.toThrow('Unable to load transaction history');
  expect(m.getUser).not.toHaveBeenCalled(); expect(m.from).not.toHaveBeenCalled();
});

it('isolates owners even with the same public key and hides inherited placeholder rows', async () => {
  client.setDefaultOptions({ queries: { placeholderData: previous => previous } });
  const { result, rerender } = renderHook(useTransactionHistory, { wrapper });
  await waitFor(() => expect(result.current.transactions[0]?.user_id).toBe('A'));
  const pending = deferred<{ data: ReturnType<typeof row>[]; error: null }>(); m.history.mockReturnValueOnce(pending.promise);
  m.auth.user = { id: 'B' }; rerender();
  expect(result.current.transactions).toEqual([]); expect(result.current.isLoading).toBe(true);
  await act(async () => pending.resolve({ data: [row('B')], error: null }));
  await waitFor(() => expect(result.current.transactions[0]?.user_id).toBe('B'));
  expect(client.getQueryData(['transaction-history', 'A', 'key-A'])).toMatchObject({ ownerId: 'A' });
});
it('ignores late query results across an account-key change', async () => {
  const pending = deferred<{ data: ReturnType<typeof row>[]; error: null }>(); m.history.mockReturnValueOnce(pending.promise);
  const { result, rerender } = renderHook(useTransactionHistory, { wrapper });
  await waitFor(() => expect(m.history).toHaveBeenCalledTimes(1));
  m.accountKey = 'key-new'; rerender();
  await waitFor(() => expect(result.current.transactions[0]?.id).toBe('A-row'));
  await act(async () => pending.resolve({ data: [{ ...row('A'), id: 'old-key-row' }], error: null }));
  expect(result.current.transactions[0]?.id).toBe('A-row');
});
it.each(['logout', 'loading', 'unmount'])('rejects retained refresh after %s without database work', async mode => {
  const { result, rerender, unmount } = renderHook(useTransactionHistory, { wrapper });
  await waitFor(() => expect(result.current.transactions).toHaveLength(1));
  const refresh = result.current.refetch;
  if (mode === 'unmount') unmount(); else { if (mode === 'logout') m.auth.user = null; else m.auth.loading = true; rerender(); expect(result.current.transactions).toEqual([]); }
  const reads = m.from.mock.calls.length;
  await expect(refresh()).rejects.toThrow('Account changed'); expect(m.from).toHaveBeenCalledTimes(reads);
});
it('refreshes only exact originating keys and returns unwrapped rows with a guarded nested refresh', async () => {
  const { result, rerender } = renderHook(useTransactionHistory, { wrapper });
  await waitFor(() => expect(result.current.transactions).toHaveLength(1));
  const invalidate = vi.spyOn(client, 'invalidateQueries');
  const refreshed = await result.current.refetch();
  expect(refreshed.data).toEqual([row('A')]);
  expect(await refreshed.promise).toEqual([row('A')]);
  expect(invalidate.mock.calls).toEqual([
    [{ queryKey: ['transaction-history', 'A', 'key-A'], exact: true, refetchType: 'none' }],
    [{ queryKey: ['stellar', 'account', 'A', 'key-A', 'balance'], exact: true }],
  ]);
  m.auth.user = { id: 'B' }; rerender();
  await expect(refreshed.refetch()).rejects.toThrow('Account changed');
});
it('rejects a delayed refresh completion after switching owners', async () => {
  const { result, rerender } = renderHook(useTransactionHistory, { wrapper });
  await waitFor(() => expect(result.current.transactions).toHaveLength(1));
  const pending = deferred<{ data: ReturnType<typeof row>[]; error: null }>(); m.history.mockReturnValueOnce(pending.promise);
  const refresh = result.current.refetch();
  await waitFor(() => expect(m.history).toHaveBeenCalledTimes(2));
  m.auth.user = { id: 'B' }; rerender();
  await waitFor(() => expect(result.current.transactions[0]?.user_id).toBe('B'));
  await act(async () => pending.resolve({ data: [row('A')], error: null }));
  await expect(refresh).rejects.toThrow();
  expect(result.current.transactions[0]?.user_id).toBe('B');
});
it('reports failed refreshes as rejection and error state instead of successful empty data', async () => {
  const { result } = renderHook(useTransactionHistory, { wrapper });
  await waitFor(() => expect(result.current.transactions).toHaveLength(1));
  m.history.mockResolvedValue({ data: null, error: new Error('private') });
  await expect(result.current.refetch()).rejects.toThrow('Unable to load transaction history');
  await waitFor(() => expect(result.current.error).toBe(true));
  expect(result.current.transactions).toEqual([]);
});


it('renders schema-native amount and unknown status in the dormant status view', async () => {
  m.history.mockResolvedValue({ data: [{ ...row('A'), transaction_type: 'payment' }], error: null });
  render(<TransactionStatus />, { wrapper });
  await waitFor(() => expect(screen.getByText('12.00 EUR')).toBeInTheDocument());
  expect(screen.getByText('Unknown')).toBeInTheDocument();
  expect(screen.queryByText('Completed')).not.toBeInTheDocument();
  expect(screen.getByText('Payment')).toBeInTheDocument();
});

it('shows history errors and offers retry in the dormant status view', async () => {
  m.history.mockResolvedValue({ data: null, error: new Error('private') });
  render(<TransactionStatus />, { wrapper });
  await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Transaction history unavailable'), { timeout: 4000 });
  m.history.mockResolvedValue({ data: [row('A')], error: null });
  fireEvent.click(screen.getByRole('button', { name: 'Try Again' }));
  await waitFor(() => expect(screen.getByText('12.00 EUR')).toBeInTheDocument());
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});
