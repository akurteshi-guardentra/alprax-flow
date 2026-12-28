import { StrictMode, type ReactNode } from 'react';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
const m = vi.hoisted(() => ({ auth: { user: { id: 'A' } as { id: string } | null, loading: false }, getUser: vi.fn(), from: vi.fn(), read: vi.fn(), insert: vi.fn(), success: vi.fn(), error: vi.fn(), eq: vi.fn(), insertPayload: undefined as unknown }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => m.auth }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { auth: { getUser: m.getUser }, from: m.from } }));
vi.mock('sonner', () => ({ toast: { success: m.success, error: m.error } }));
import { useFavoriteRecipients } from '@/hooks/useFavoriteRecipients';
let client: QueryClient;
const wrapper = ({ children }: { children: ReactNode }) => <StrictMode><QueryClientProvider client={client}>{children}</QueryClientProvider></StrictMode>;
const input = { recipient_name: 'Saved', stellar_address: 'GTEST', country: 'US', currency: 'USD' };
function row(owner: string) { return { ...input, id: `${owner}-recipient`, user_id: owner }; }
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { promise, resolve }; }
beforeEach(() => {
  vi.resetAllMocks(); m.auth.user = { id: 'A' }; m.auth.loading = false;
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  m.getUser.mockImplementation(async () => ({ data: { user: m.auth.user }, error: null }));
  m.read.mockImplementation(async (owner: string) => ({ data: [row(owner)], error: null }));
  m.insert.mockResolvedValue({ data: row('A'), error: null });
  m.from.mockImplementation(() => {
    let owner = '';
    const chain = { select: () => chain, order: () => chain,
      eq: (key: string, value: string) => { m.eq(key, value); owner = value; return chain; },
      returns: () => m.read(owner), insert: (value: unknown) => { m.insertPayload = value; return chain; }, single: () => m.insert() };
    return chain;
  });
});
afterEach(() => { cleanup(); client.clear(); });

it('filters reads and hides previous-owner placeholders', async () => {
  client.setDefaultOptions({ queries: { retry: false, placeholderData: previous => previous } });
  const { result, rerender } = renderHook(useFavoriteRecipients, { wrapper });
  await waitFor(() => expect(result.current.recipients?.[0].user_id).toBe('A'));
  const pending = deferred<{ data: ReturnType<typeof row>[]; error: null }>();
  m.read.mockReturnValueOnce(pending.promise);
  m.auth.user = { id: 'B' }; rerender();
  expect(result.current.recipients).toBeUndefined(); expect(result.current.isLoading).toBe(true);
  await act(async () => pending.resolve({ data: [row('B')], error: null }));
  await waitFor(() => expect(result.current.recipients?.[0].user_id).toBe('B'));
  expect(m.eq).toHaveBeenCalledWith('user_id', 'A'); expect(m.eq).toHaveBeenCalledWith('user_id', 'B');
});

it('discards a late read after switching owner', async () => {
  const pending = deferred<{ data: ReturnType<typeof row>[]; error: null }>(); m.read.mockReturnValueOnce(pending.promise);
  const { result, rerender } = renderHook(useFavoriteRecipients, { wrapper });
  await waitFor(() => expect(m.read).toHaveBeenCalled());
  m.auth.user = { id: 'B' }; rerender();
  await waitFor(() => expect(result.current.recipients?.[0].user_id).toBe('B'));
  await act(async () => pending.resolve({ data: [row('A')], error: null }));
  expect(result.current.recipients?.[0].user_id).toBe('B');
});

it.each(['mismatch', 'auth error'])('rejects %s before database access', async mode => {
  m.getUser.mockResolvedValue({ data: { user: { id: mode === 'mismatch' ? 'B' : 'A' } }, error: mode === 'auth error' ? new Error('auth') : null });
  const { result } = renderHook(useFavoriteRecipients, { wrapper });
  await waitFor(() => expect(result.current.recipientsError).toBeTruthy());
  expect(m.from).not.toHaveBeenCalled();
});

it.each(['database', 'foreign row'])('reports %s failures rather than empty success', async mode => {
  m.read.mockResolvedValue({ data: mode === 'foreign row' ? [row('B')] : null, error: mode === 'database' ? new Error('private') : null });
  const { result } = renderHook(useFavoriteRecipients, { wrapper });
  await waitFor(() => expect(result.current.recipientsError).toBeTruthy());
  expect(result.current.recipients).toBeUndefined();
});

it('disables stale add/refetch/options across owner changes and logout', async () => {
  const { result, rerender } = renderHook(useFavoriteRecipients, { wrapper });
  await waitFor(() => expect(result.current.recipients).toHaveLength(1));
  const old = result.current; const onError = vi.fn();
  m.auth.user = { id: 'B' }; rerender();
  await waitFor(() => expect(result.current.recipients?.[0].user_id).toBe('B'));
  const count = m.from.mock.calls.length;
  old.addRecipient(input, { onError }); await old.refetchRecipients();
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 10)); });
  expect(m.from).toHaveBeenCalledTimes(count); expect(onError).not.toHaveBeenCalled();
  m.auth.user = null; rerender(); expect(result.current.recipients).toBeUndefined();
});

it('adds for the captured owner and suppresses late options/toasts after unmount', async () => {
  const { result, unmount } = renderHook(useFavoriteRecipients, { wrapper });
  await waitFor(() => expect(result.current.recipients).toHaveLength(1));
  const pending = deferred<{ data: ReturnType<typeof row>; error: null }>(); m.insert.mockReturnValueOnce(pending.promise);
  const onSuccess = vi.fn(); result.current.addRecipient(input, { onSuccess });
  await waitFor(() => expect(m.insert).toHaveBeenCalled());
  expect(m.insertPayload).toEqual([{ ...input, relationship: undefined, user_id: 'A' }]);
  unmount(); await act(async () => pending.resolve({ data: row('A'), error: null }));
  expect(onSuccess).not.toHaveBeenCalled(); expect(m.success).not.toHaveBeenCalled();
});

it('returns recipient arrays from an active manual refresh', async () => {
  const { result } = renderHook(useFavoriteRecipients, { wrapper });
  await waitFor(() => expect(result.current.recipients).toHaveLength(1));
  const refreshed = await result.current.refetchRecipients();
  expect(refreshed?.data).toEqual([row('A')]);
});

it('does not return previous-owner data from a delayed manual refresh', async () => {
  const { result, rerender } = renderHook(useFavoriteRecipients, { wrapper });
  await waitFor(() => expect(result.current.recipients).toHaveLength(1));
  const pending = deferred<{ data: ReturnType<typeof row>[]; error: null }>();
  m.read.mockReturnValueOnce(pending.promise);
  const refresh = result.current.refetchRecipients();
  await waitFor(() => expect(m.read).toHaveBeenCalledTimes(2));
  m.auth.user = { id: 'B' }; rerender();
  await waitFor(() => expect(result.current.recipients?.[0].user_id).toBe('B'));
  await act(async () => pending.resolve({ data: [row('A')], error: null }));
  expect(await refresh).toBeUndefined();
});

it('removes only the owner\'s own row and says so when nothing was removed', async () => {
  const { result, rerender } = renderHook(useFavoriteRecipients, { wrapper });
  await waitFor(() => expect(result.current.recipients).toHaveLength(1));
  const filters: Record<string, string> = {}, answer = vi.fn().mockResolvedValue({ data: [], error: null });
  const chain = { delete: () => chain, eq: (key: string, value: string) => { filters[key] = value; return chain; }, select: answer };
  m.from.mockReturnValueOnce(chain);
  act(() => result.current.removeRecipient('A-recipient'));
  await waitFor(() => expect(m.error).toHaveBeenCalledOnce());
  expect(filters).toEqual({ id: 'A-recipient', user_id: 'A' });
  const old = result.current, calls = m.from.mock.calls.length;
  m.auth.user = null; rerender(); old.removeRecipient('A-recipient');
  expect(m.from).toHaveBeenCalledTimes(calls);
});
