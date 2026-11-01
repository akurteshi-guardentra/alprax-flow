import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider, keepPreviousData } from '@tanstack/react-query';
import type { PropsWithChildren } from 'react';

const mocks = vi.hoisted(() => ({
  auth: { user: null as { id: string } | null, loading: false },
  getUser: vi.fn(), read: vi.fn(), insert: vi.fn(), remove: vi.fn(), from: vi.fn(),
  success: vi.fn(), error: vi.fn(),
}));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => mocks.auth }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { auth: { getUser: mocks.getUser }, from: mocks.from } }));
vi.mock('sonner', () => ({ toast: { success: mocks.success, error: mocks.error } }));
import { useTransactions, type Transaction } from '@/hooks/useTransactions';

const ownerA = '11111111-1111-4111-8111-111111111111';
const ownerB = '22222222-2222-4222-8222-222222222222';
const transactionId = '33333333-3333-4333-8333-333333333333';
const newTransaction = { type: 'expense' as const, amount: 12, currency: 'usd', category: 'fixture',
  description: 'Synthetic transaction', date: '2026-11-01', status: 'completed' as const };
const row = (ownerId: string): Transaction => ({ ...newTransaction, id: transactionId, user_id: ownerId });
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}
const clients: QueryClient[] = [];
function setup() {
  const client = new QueryClient({ defaultOptions: {
    queries: { retry: false, gcTime: Infinity, staleTime: Infinity, placeholderData: keepPreviousData },
    mutations: { retry: false },
  } });
  clients.push(client);
  const wrapper = ({ children }: PropsWithChildren) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  return { client, ...renderHook(() => useTransactions(), { wrapper }) };
}
async function ready() {
  const hook = setup();
  await waitFor(() => expect(hook.result.current.transactions).toEqual([row(ownerA)]));
  return hook;
}
function latestMutation(client: QueryClient) {
  const mutations = client.getMutationCache().getAll();
  return mutations[mutations.length - 1];
}
beforeEach(() => {
  vi.clearAllMocks();
  mocks.getUser.mockReset();
  mocks.read.mockReset();
  mocks.auth = { user: { id: ownerA }, loading: false };
  mocks.getUser.mockImplementation(async () => ({ data: { user: mocks.auth.user }, error: null }));
  mocks.read.mockImplementation(async ({ value }: { value: string }) => ({ data: [row(value)], error: null }));
  mocks.insert.mockImplementation(async (values: Array<Omit<Transaction, 'id'>>) => ({ data: { ...values[0], id: transactionId }, error: null }));
  mocks.remove.mockResolvedValue({ error: null });
  mocks.from.mockImplementation(() => ({
    select: () => ({ eq: (field: string, value: string) => ({ order: () => mocks.read({ field, value }) }) }),
    insert: (values: Array<Omit<Transaction, 'id'>>) => ({ select: () => ({ single: () => mocks.insert(values) }) }),
    delete: () => ({ eq: (field: string, value: string) => ({ eq: (ownerField: string, ownerValue: string) => mocks.remove({ [field]: value, [ownerField]: ownerValue }) }) }),
  }));
});
afterEach(() => { cleanup(); clients.splice(0).forEach(client => client.clear()); });

describe('transaction account query isolation', () => {
  it('uses the verified owner in its key and read filter', async () => {
    const { client } = await ready();
    expect(mocks.read).toHaveBeenCalledWith({ field: 'user_id', value: ownerA });
    expect(client.getQueryData(['transactions', ownerA])).toEqual({ ownerId: ownerA, transactions: [row(ownerA)] });
    expect(client.getQueryData(['transactions'])).toBeUndefined();
  });

  it('does not show A rows as placeholder data while B loads', async () => {
    const { result, rerender } = await ready();
    const pendingB = deferred<{ data: Transaction[]; error: null }>();
    mocks.read.mockReturnValueOnce(pendingB.promise);
    mocks.auth = { user: { id: ownerB }, loading: false };
    rerender();
    expect(result.current.transactions).toBeUndefined();
    await waitFor(() => expect(mocks.read).toHaveBeenCalledWith({ field: 'user_id', value: ownerB }));
    expect(result.current.transactions).toBeUndefined();
    await act(async () => pendingB.resolve({ data: [row(ownerB)], error: null }));
    await waitFor(() => expect(result.current.transactions).toEqual([row(ownerB)]));
  });

  it('keeps late A responses away from the current B display', async () => {
    const pendingA = deferred<{ data: Transaction[]; error: null }>();
    mocks.read.mockImplementation(({ value }: { value: string }) => value === ownerA
      ? pendingA.promise : Promise.resolve({ data: [row(ownerB)], error: null }));
    const { result, rerender } = setup();
    await waitFor(() => expect(mocks.read).toHaveBeenCalledWith({ field: 'user_id', value: ownerA }));
    mocks.auth = { user: { id: ownerB }, loading: false };
    rerender();
    await waitFor(() => expect(result.current.transactions).toEqual([row(ownerB)]));
    await act(async () => pendingA.resolve({ data: [row(ownerA)], error: null }));
    expect(result.current.transactions).toEqual([row(ownerB)]);
  });

  it('hides cached data during auth loading and logout without querying anonymously', async () => {
    const { result, rerender } = await ready();
    const calls = mocks.from.mock.calls.length;
    mocks.auth = { user: { id: ownerA }, loading: true };
    rerender();
    expect(result.current.transactions).toBeUndefined();
    expect(result.current.isLoading).toBe(true);
    mocks.auth = { user: null, loading: false };
    rerender();
    expect(result.current.transactions).toBeUndefined();
    expect(result.current.isLoading).toBe(false);
    expect(mocks.from).toHaveBeenCalledTimes(calls);
  });

  it('does not read when the verified user differs from the context owner', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: { id: ownerB } }, error: null });
    const { client, result } = setup();
    await waitFor(() => expect(client.getQueryState(['transactions', ownerA])?.status).toBe('error'));
    expect(mocks.from).not.toHaveBeenCalled();
    expect(result.current.transactions).toBeUndefined();
  });

  it('rejects rows belonging to another owner despite the requested filter', async () => {
    mocks.read.mockResolvedValue({ data: [row(ownerB)], error: null });
    const { client, result } = setup();
    await waitFor(() => expect(client.getQueryState(['transactions', ownerA])?.status).toBe('error'));
    expect(result.current.transactions).toBeUndefined();
  });
});

describe('transaction account mutation isolation', () => {
  it.each(['add', 'delete'] as const)('rejects stale A %s callbacks after switching to B', async operation => {
    const { result, rerender, client } = await ready();
    const staleAdd = result.current.addTransaction;
    const staleDelete = result.current.deleteTransaction;
    mocks.auth = { user: { id: ownerB }, loading: false };
    rerender();
    await waitFor(() => expect(result.current.transactions).toEqual([row(ownerB)]));
    act(() => { if (operation === 'add') staleAdd(newTransaction); else staleDelete(transactionId); });
    await waitFor(() => expect(latestMutation(client)?.state.status).toBe('error'));
    expect(mocks.insert).not.toHaveBeenCalled();
    expect(mocks.remove).not.toHaveBeenCalled();
    expect(mocks.success).not.toHaveBeenCalled();
  });

  it.each(['add', 'delete'] as const)('rejects %s when verified auth changed before mutation', async operation => {
    const { result, client } = await ready();
    mocks.getUser.mockResolvedValue({ data: { user: { id: ownerB } }, error: null });
    act(() => { if (operation === 'add') result.current.addTransaction(newTransaction); else result.current.deleteTransaction(transactionId); });
    await waitFor(() => expect(latestMutation(client)?.state.status).toBe('error'));
    expect(mocks.insert).not.toHaveBeenCalled();
    expect(mocks.remove).not.toHaveBeenCalled();
  });

  it('scopes deletes by ID and verified owner while preserving callback variables', async () => {
    const { result } = await ready();
    const onSuccess = vi.fn();
    act(() => result.current.deleteTransaction(transactionId, { onSuccess }));
    await waitFor(() => expect(onSuccess).toHaveBeenCalled());
    expect(mocks.remove).toHaveBeenCalledWith({ id: transactionId, user_id: ownerA });
    expect(onSuccess.mock.calls[0][1]).toBe(transactionId);
  });

  it('sets the verified owner for adds while preserving callback variables', async () => {
    const { result } = await ready();
    const onSuccess = vi.fn();
    act(() => result.current.addTransaction(newTransaction, { onSuccess }));
    await waitFor(() => expect(onSuccess).toHaveBeenCalled());
    expect(mocks.insert).toHaveBeenCalledWith([{ ...newTransaction, user_id: ownerA }]);
    expect(onSuccess.mock.calls[0][1]).toBe(newTransaction);
  });

  it('blocks an add if the account changes while auth verification is pending', async () => {
    const { result, rerender, client } = await ready();
    const verification = deferred<{ data: { user: { id: string } }; error: null }>();
    mocks.getUser.mockReturnValueOnce(verification.promise);
    const authCalls = mocks.getUser.mock.calls.length;
    act(() => result.current.addTransaction(newTransaction));
    await waitFor(() => expect(mocks.getUser).toHaveBeenCalledTimes(authCalls + 1));
    mocks.auth = { user: { id: ownerB }, loading: false };
    rerender();
    await waitFor(() => expect(result.current.transactions).toEqual([row(ownerB)]));
    await act(async () => verification.resolve({ data: { user: { id: ownerA } }, error: null }));
    await waitFor(() => expect(latestMutation(client)?.state.status).toBe('error'));
    expect(mocks.insert).not.toHaveBeenCalled();
  });
});

it.each(['add', 'delete'] as const)('blocks retained %s callbacks after unmount', async operation => {
  const { result, unmount, client } = await ready();
  const oldAdd = result.current.addTransaction;
  const oldDelete = result.current.deleteTransaction;
  const authCalls = mocks.getUser.mock.calls.length;
  unmount();
  act(() => { if (operation === 'add') oldAdd(newTransaction); else oldDelete(transactionId); });
  await waitFor(() => expect(latestMutation(client)?.state.status).toBe('error'));
  expect(mocks.getUser).toHaveBeenCalledTimes(authCalls);
  expect(mocks.insert).not.toHaveBeenCalled();
  expect(mocks.remove).not.toHaveBeenCalled();
});

it.each(['loading', 'logged out'] as const)('does not start a query while %s', state => {
  mocks.auth = state === 'loading' ? { user: { id: ownerA }, loading: true } : { user: null, loading: false };
  const { result } = setup();
  expect(result.current.transactions).toBeUndefined();
  expect(mocks.getUser).not.toHaveBeenCalled();
  expect(mocks.from).not.toHaveBeenCalled();
});

it('does not show success or call old UI handlers after an in-flight add changes accounts', async () => {
  const { result, rerender, client } = await ready();
  const pendingInsert = deferred<{ data: Transaction; error: null }>();
  mocks.insert.mockReturnValueOnce(pendingInsert.promise);
  const onSuccess = vi.fn();
  act(() => result.current.addTransaction(newTransaction, { onSuccess }));
  await waitFor(() => expect(mocks.insert).toHaveBeenCalled());
  mocks.auth = { user: { id: ownerB }, loading: false };
  rerender();
  await waitFor(() => expect(result.current.transactions).toEqual([row(ownerB)]));
  await act(async () => pendingInsert.resolve({ data: row(ownerA), error: null }));
  await waitFor(() => expect(latestMutation(client)?.state.status).toBe('success'));
  expect(mocks.success).not.toHaveBeenCalled();
  expect(onSuccess).not.toHaveBeenCalled();
  expect(result.current.transactions).toEqual([row(ownerB)]);
});
