import { StrictMode, type ReactNode } from 'react';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({
  auth: { user: { id: 'A' } as { id: string } | null, loading: false },
  getUser: vi.fn(), from: vi.fn(), balance: vi.fn(), convert: vi.fn(), fund: vi.fn(), create: vi.fn(),
  success: vi.fn(), error: vi.fn(),
}));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => mocks.auth }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { auth: { getUser: mocks.getUser }, from: mocks.from } }));
vi.mock('@/lib/stellar/enhanced-account', () => ({ createStellarAccountForUser: mocks.create, ensureSufficientFunds: mocks.fund }));
vi.mock('@/lib/stellar/utils', () => ({ getBalance: mocks.balance }));
vi.mock('@/lib/currency/abstractionLayer', () => ({ convertXLMToFiat: mocks.convert, getUserPreferredCurrency: vi.fn(), generateAccountId: vi.fn() }));
vi.mock('sonner', () => ({ toast: { success: mocks.success, error: mocks.error } }));
import { AbstractAccountService } from '@/services/account/AbstractAccountService';
import { useUserAccount } from '@/hooks/useUserAccount';

let client: QueryClient;
const wrapper = ({ children }: { children: ReactNode }) => <StrictMode><QueryClientProvider client={client}>{children}</QueryClientProvider></StrictMode>;
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { promise, resolve }; }
function tables(profileError: unknown = null, accountError: unknown = null) {
  mocks.from.mockImplementation((table: string) => {
    let owner = '';
    const chain = {
      select: vi.fn(() => chain), update: vi.fn(() => chain),
      eq: vi.fn((_key: string, value: string) => { owner = value; return chain; }),
      order: vi.fn(() => chain), limit: vi.fn(() => chain),
      maybeSingle: vi.fn(async () => table === 'profiles'
        ? { data: { user_account_id: owner, preferred_currency: 'USD' }, error: profileError }
        : { data: { public_key: owner, created_at: '2026-01-01' }, error: accountError }),
      single: vi.fn(async () => ({ data: { public_key: owner, created_at: '2026-01-01' }, error: accountError })),
      then: (resolve: (value: { error: null }) => void) => Promise.resolve({ error: null }).then(resolve),
    };
    return chain;
  });
}
beforeEach(() => {
  vi.resetAllMocks();
  mocks.auth.user = { id: 'A' }; mocks.auth.loading = false;
  mocks.getUser.mockImplementation(async () => ({ data: { user: mocks.auth.user }, error: null }));
  mocks.balance.mockResolvedValue([{ asset: 'XLM', balance: '10' }]);
  mocks.convert.mockImplementation(async (amount: number) => amount * 2);
  tables();
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
});
afterEach(() => { cleanup(); client.clear(); vi.restoreAllMocks(); });

it('isolates A and B account caches and hides foreign placeholder data', async () => {
  client.setDefaultOptions({ queries: { retry: false, placeholderData: previous => previous } });
  const { result, rerender } = renderHook(useUserAccount, { wrapper });
  await waitFor(() => expect(result.current.accountId).toBe('A'));
  const pending = deferred<Array<{ asset: string; balance: string }>>();
  mocks.balance.mockReturnValueOnce(pending.promise);
  mocks.auth.user = { id: 'B' }; rerender();
  expect(result.current.account).toBeUndefined();
  expect(result.current.isLoading).toBe(true);
  await act(async () => pending.resolve([{ asset: 'XLM', balance: '3' }]));
  await waitFor(() => expect(result.current.accountId).toBe('B'));
  expect(result.current.balance).toBe(6);
  expect(client.getQueryData(['user-account', 'A'])).toMatchObject({ ownerId: 'A' });
});

it('discards a delayed previous-owner result', async () => {
  const pending = deferred<Array<{ asset: string; balance: string }>>();
  mocks.balance.mockReturnValueOnce(pending.promise);
  const { result, rerender } = renderHook(useUserAccount, { wrapper });
  await waitFor(() => expect(mocks.balance).toHaveBeenCalledWith('A'));
  mocks.auth.user = { id: 'B' }; rerender();
  await waitFor(() => expect(result.current.accountId).toBe('B'));
  await act(async () => pending.resolve([{ asset: 'XLM', balance: '999' }]));
  expect(result.current.accountId).toBe('B'); expect(result.current.balance).toBe(20);
});

it.each(['logout', 'loading'])('hides account during %s and disables retained actions', async state => {
  const { result, rerender } = renderHook(useUserAccount, { wrapper });
  await waitFor(() => expect(result.current.accountId).toBe('A'));
  const old = result.current;
  if (state === 'logout') mocks.auth.user = null; else mocks.auth.loading = true;
  rerender();
  expect(result.current.account).toBeUndefined();
  const count = mocks.from.mock.calls.length;
  expect(await old.updateCurrency('EUR')).toBe(false);
  await old.refreshAccount();
  expect(mocks.from).toHaveBeenCalledTimes(count);
});

it('does not let an A currency callback adopt B or run after unmount', async () => {
  const { result, rerender, unmount } = renderHook(useUserAccount, { wrapper });
  await waitFor(() => expect(result.current.accountId).toBe('A'));
  const old = result.current.updateCurrency;
  mocks.auth.user = { id: 'B' }; rerender();
  expect(await old('GBP')).toBe(false);
  await waitFor(() => expect(result.current.accountId).toBe('B'));
  const current = result.current.updateCurrency;
  unmount(); expect(await current('EUR')).toBe(false);
  expect(mocks.success).not.toHaveBeenCalled();
});

it.each(['mismatch', 'error', 'missing'])('rejects %s authentication before database access', async mode => {
  mocks.getUser.mockResolvedValue({ data: { user: mode === 'missing' ? null : { id: 'B' } }, error: mode === 'error' ? new Error('auth') : null });
  await expect(AbstractAccountService.getAccount('A')).rejects.toThrow('Failed to load account');
  expect(await AbstractAccountService.updatePreferredCurrency('A', 'EUR')).toBe(false);
  expect(mocks.from).not.toHaveBeenCalled();
});

it('keeps zero balance zero without any funding or conversion', async () => {
  mocks.balance.mockResolvedValue([{ asset: 'XLM', balance: '0' }]);
  expect(await AbstractAccountService.getAccount('A')).toMatchObject({ balance: 0 });
  expect(mocks.fund).not.toHaveBeenCalled(); expect(mocks.create).not.toHaveBeenCalled(); expect(mocks.convert).not.toHaveBeenCalled();
});

it.each(['profile', 'account', 'network', 'conversion'])('surfaces %s failure without a synthetic account', async mode => {
  if (mode === 'profile') tables(new Error('profile'));
  if (mode === 'account') tables(null, new Error('account'));
  if (mode === 'network') mocks.balance.mockRejectedValue(new Error('network'));
  if (mode === 'conversion') mocks.convert.mockRejectedValue(new Error('conversion'));
  const { result } = renderHook(useUserAccount, { wrapper });
  await waitFor(() => expect(result.current.error).toBeTruthy());
  expect(result.current.account).toBeUndefined(); expect(mocks.fund).not.toHaveBeenCalled();
});

it('rejects unsupported runtime currency before auth or writes', async () => {
  expect(await Reflect.apply(AbstractAccountService.updatePreferredCurrency, AbstractAccountService, ['A', 'BTC'])).toBe(false);
  expect(mocks.getUser).not.toHaveBeenCalled(); expect(mocks.from).not.toHaveBeenCalled();
});


it('rejects missing native balance returned by the legacy network error fallback', async () => {
  mocks.balance.mockResolvedValue([]);
  await expect(AbstractAccountService.getAccount('A')).rejects.toThrow('Failed to load account');
  expect(mocks.fund).not.toHaveBeenCalled();
});

it('stops an in-flight currency verification after its originating owner changes', async () => {
  const { result, rerender } = renderHook(useUserAccount, { wrapper });
  await waitFor(() => expect(result.current.accountId).toBe('A'));
  const pending = deferred<{ data: { user: { id: string } }; error: null }>();
  mocks.getUser.mockReturnValueOnce(pending.promise);
  const update = result.current.updateCurrency('EUR');
  mocks.auth.user = { id: 'B' }; rerender();
  await waitFor(() => expect(result.current.accountId).toBe('B'));
  const dbCount = mocks.from.mock.calls.length;
  await act(async () => pending.resolve({ data: { user: { id: 'A' } }, error: null }));
  expect(await update).toBe(false);
  expect(mocks.from).toHaveBeenCalledTimes(dbCount);
  expect(mocks.success).not.toHaveBeenCalled();
});


it('returns null for a successful missing account read without network or creation', async () => {
  mocks.from.mockImplementation(() => {
    const chain = { select: () => chain, eq: () => chain, order: () => chain, limit: () => chain,
      maybeSingle: async () => ({ data: null, error: null }) };
    return chain;
  });
  expect(await AbstractAccountService.getAccount('A')).toBeNull();
  expect(mocks.balance).not.toHaveBeenCalled(); expect(mocks.create).not.toHaveBeenCalled();
});
it('updates only the originating owner and refreshes with a success notice', async () => {
  const { result } = renderHook(useUserAccount, { wrapper });
  await waitFor(() => expect(result.current.accountId).toBe('A'));
  const invalidation = vi.spyOn(client, 'invalidateQueries');
  expect(await result.current.updateCurrency('EUR')).toBe(true);
  const mutation = mocks.from.mock.results.map(call => call.value).find(chain => chain.update.mock.calls.length > 0);
  expect(mutation.update).toHaveBeenCalledWith({ preferred_currency: 'EUR' });
  expect(mutation.eq).toHaveBeenCalledWith('id', 'A');
  expect(invalidation).toHaveBeenCalledWith({ queryKey: ['user-account', 'A'], exact: true });
  expect(mocks.success).toHaveBeenCalledWith('Currency updated to EUR');
});

it.each(['', ' ', ' 1', '1 ', '0x10', '1e2', '-1', 'NaN', 'Infinity', '1.12345678'])('rejects malformed native balance %s', async balance => {
  mocks.balance.mockResolvedValue([{ asset: 'XLM', balance }]);
  await expect(AbstractAccountService.getAccount('A')).rejects.toThrow('Failed to load account');
  expect(mocks.convert).not.toHaveBeenCalled();
});

it.each([NaN, Infinity, -1])('rejects invalid converted balance %s', async balance => {
  mocks.convert.mockResolvedValue(balance);
  await expect(AbstractAccountService.getAccount('A')).rejects.toThrow('Failed to load account');
});
