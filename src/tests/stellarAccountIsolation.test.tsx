import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider, keepPreviousData } from '@tanstack/react-query';
import type { PropsWithChildren } from 'react';
import type { Tables } from '@/integrations/supabase/types';

const mocks = vi.hoisted(() => ({
  auth: { user: null as { id: string } | null, loading: false },
  getUser: vi.fn(), from: vi.fn(), read: vi.fn(), insert: vi.fn(), load: vi.fn(),
  encrypt: vi.fn(), random: vi.fn(), fetch: vi.fn(), success: vi.fn(), error: vi.fn(),
  keys: ['G' + 'A'.repeat(55), 'G' + 'B'.repeat(55), 'G' + 'C'.repeat(55)],
}));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => mocks.auth }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { auth: { getUser: mocks.getUser }, from: mocks.from } }));
vi.mock('@/lib/security/encryption', () => ({ encryptStellarSecret: mocks.encrypt }));
vi.mock('@stellar/stellar-sdk', () => ({
  Keypair: { random: mocks.random },
}));
vi.mock('@/lib/stellar/read-account', () => ({ readAccount: mocks.load }));
vi.mock('@/lib/stellar/address', () => ({ isAccountAddress: (value: string) => mocks.keys.includes(value) }));
vi.mock('sonner', () => ({ toast: { success: mocks.success, error: mocks.error } }));
import { useStellarAccount } from '@/hooks/useStellarAccount';

const ownerA = '11111111-1111-4111-8111-111111111111';
const ownerB = '22222222-2222-4222-8222-222222222222';
const [keyA, keyB, newKey] = mocks.keys;
function row(ownerId: string, publicKey = ownerId === ownerA ? keyA : keyB): Tables<'stellar_accounts'> {
  return { id: ownerId, user_id: ownerId, public_key: publicKey, encrypted_secret: 'synthetic-ciphertext',
    account_name: null, created_at: '2026-11-01T10:00:00Z', is_primary: true, last_sync_at: null };
}
function horizon(publicKey: string, amount = '12.0000000') {
  return { id: publicKey, account_id: publicKey, sequence: '1', subentry_count: 0,
    balances: [{ asset_type: 'native', balance: amount }], signers: [],
    flags: { auth_required: false, auth_revocable: false, auth_immutable: false, auth_clawback_enabled: false },
    thresholds: { low_threshold: 0, med_threshold: 0, high_threshold: 0 } };
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}
const clients: QueryClient[] = [];
function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity, gcTime: Infinity, placeholderData: keepPreviousData } } });
  clients.push(client);
  const wrapper = ({ children }: PropsWithChildren) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  return { client, ...renderHook(() => useStellarAccount(), { wrapper }) };
}
async function ready() {
  const hook = setup();
  await waitFor(() => expect(hook.result.current.accountData?.account_id).toBe(keyA));
  return hook;
}
beforeEach(() => {
  vi.resetAllMocks();
  mocks.auth = { user: { id: ownerA }, loading: false };
  mocks.getUser.mockImplementation(async () => ({ data: { user: mocks.auth.user }, error: null }));
  mocks.read.mockImplementation(async (ownerId: string) => ({ data: [row(ownerId)], error: null }));
  mocks.load.mockImplementation(async (publicKey: string) => horizon(publicKey));
  mocks.random.mockReturnValue({ publicKey: () => newKey, secret: () => 'synthetic-secret' });
  mocks.encrypt.mockResolvedValue('synthetic-ciphertext');
  mocks.insert.mockImplementation(async (value: { user_id: string; public_key: string }) => ({ data: row(value.user_id, value.public_key), error: null }));
  mocks.fetch.mockResolvedValue({ ok: true });
  vi.stubGlobal('fetch', mocks.fetch);
  mocks.from.mockImplementation(() => ({
    select: () => ({ eq: (_field: string, ownerId: string) => ({ order: () => ({ order: () => mocks.read(ownerId) }) }) }),
    insert: (value: { user_id: string; public_key: string }) => ({ select: () => ({ single: () => mocks.insert(value) }) }),
  }));
});
afterEach(() => { cleanup(); clients.splice(0).forEach(client => client.clear()); vi.unstubAllGlobals(); });

it('uses verified owner keys and filters for both account and balance data', async () => {
  const { client, result } = await ready();
  expect(mocks.read).toHaveBeenCalledWith(ownerA);
  expect(client.getQueryData(['stellar', 'accounts', ownerA])).toMatchObject({ ownerId: ownerA });
  expect(client.getQueryData(['stellar', 'account', ownerA, keyA, 'balance'])).toMatchObject({ ownerId: ownerA, publicKey: keyA });
  expect(result.current.balance).toEqual(horizon(keyA).balances);
  expect(client.getQueryData(['stellar', 'accounts'])).toBeUndefined();
});
it('hides every A output while B accounts and balance are pending, including placeholders', async () => {
  const { result, rerender } = await ready();
  const accountsB = deferred<{ data: Tables<'stellar_accounts'>[]; error: null }>();
  const balanceB = deferred<ReturnType<typeof horizon>>();
  mocks.read.mockImplementation((id: string) => id === ownerB ? accountsB.promise : Promise.resolve({ data: [row(id)], error: null }));
  mocks.load.mockImplementation((key: string) => key === keyB ? balanceB.promise : Promise.resolve(horizon(key)));
  mocks.auth = { user: { id: ownerB }, loading: false }; rerender();
  expect(result.current.stellarAccounts).toBeUndefined(); expect(result.current.primaryAccount).toBeUndefined();
  expect(result.current.account).toBeNull(); expect(result.current.publicKey).toBeUndefined();
  expect(result.current.accountData).toBeNull(); expect(result.current.balance).toEqual([]);
  await waitFor(() => expect(mocks.read).toHaveBeenCalledWith(ownerB));
  await act(async () => accountsB.resolve({ data: [row(ownerB)], error: null }));
  await waitFor(() => expect(mocks.load).toHaveBeenCalledWith(keyB));
  expect(result.current.accountData).toBeNull(); expect(result.current.balance).toEqual([]);
  await act(async () => balanceB.resolve(horizon(keyB, '20.0000000')));
  await waitFor(() => expect(result.current.accountData?.account_id).toBe(keyB));
  expect(result.current.balance[0].balance).toBe('20.0000000');
});
it('does not adopt a late previous-owner account response', async () => {
  const pending = deferred<{ data: Tables<'stellar_accounts'>[]; error: null }>();
  mocks.read.mockImplementation((id: string) => id === ownerA ? pending.promise : Promise.resolve({ data: [row(ownerB)], error: null }));
  const { result, rerender } = setup(); await waitFor(() => expect(mocks.read).toHaveBeenCalledWith(ownerA));
  mocks.auth = { user: { id: ownerB }, loading: false }; rerender();
  await waitFor(() => expect(result.current.accountData?.account_id).toBe(keyB));
  await act(async () => pending.resolve({ data: [row(ownerA)], error: null }));
  expect(result.current.publicKey).toBe(keyB); expect(result.current.primaryAccount?.user_id).toBe(ownerB);
  expect(mocks.load).not.toHaveBeenCalledWith(keyA);
});
it('does not adopt a late previous-owner Horizon response', async () => {
  const pending = deferred<ReturnType<typeof horizon>>();
  mocks.load.mockImplementation((key: string) => key === keyA ? pending.promise : Promise.resolve(horizon(key)));
  const { result, rerender } = setup(); await waitFor(() => expect(mocks.load).toHaveBeenCalledWith(keyA));
  mocks.auth = { user: { id: ownerB }, loading: false }; rerender();
  await waitFor(() => expect(result.current.accountData?.account_id).toBe(keyB));
  await act(async () => pending.resolve(horizon(keyA, '999.0000000')));
  expect(result.current.accountData?.account_id).toBe(keyB); expect(result.current.balance[0].balance).toBe('12.0000000');
});
it.each(['loading', 'logout'] as const)('hides cached accounts and blocks actions on %s', async state => {
  const { result, rerender } = await ready();
  mocks.auth = state === 'loading' ? { user: { id: ownerA }, loading: true } : { user: null, loading: false }; rerender();
  expect(result.current.account).toBeNull(); expect(result.current.stellarAccounts).toBeUndefined();
  expect(result.current.publicKey).toBeUndefined(); expect(result.current.balance).toEqual([]);
  const authCalls = mocks.getUser.mock.calls.length;
  await act(async () => { await result.current.setupAccount(); await result.current.fundAccount(); await result.current.refreshBalance(); });
  expect(mocks.getUser).toHaveBeenCalledTimes(authCalls); expect(mocks.random).not.toHaveBeenCalled(); expect(mocks.fetch).not.toHaveBeenCalled();
});
it('rejects a different verified auth owner before database or Horizon calls', async () => {
  mocks.getUser.mockResolvedValue({ data: { user: { id: ownerB } }, error: null });
  const { client, result } = setup();
  await waitFor(() => expect(client.getQueryState(['stellar', 'accounts', ownerA])?.status).toBe('error'));
  expect(mocks.from).not.toHaveBeenCalled(); expect(mocks.load).not.toHaveBeenCalled(); expect(result.current.account).toBeNull();
});
it('rejects cross-owner database rows before starting balance reads', async () => {
  mocks.read.mockResolvedValue({ data: [row(ownerB)], error: null });
  const { client, result } = setup();
  await waitFor(() => expect(client.getQueryState(['stellar', 'accounts', ownerA])?.status).toBe('error'));
  expect(mocks.load).not.toHaveBeenCalled(); expect(result.current.account).toBeNull();
});
it('invalid public key produces unavailable balance without fabricated money or Horizon requests', async () => {
  mocks.read.mockResolvedValue({ data: [row(ownerA, 'invalid')], error: null });
  const { result } = setup(); await waitFor(() => expect(result.current.primaryAccount).toBeDefined());
  expect(result.current.balance).toEqual([]); expect(result.current.accountData).toBeNull(); expect(result.current.balanceUnavailable).toBe(true);
  expect(mocks.load).not.toHaveBeenCalled(); expect(mocks.success).not.toHaveBeenCalled();
});
it('Horizon failure does not fabricate a balance or expose raw error details', async () => {
  mocks.load.mockRejectedValue(new Error('synthetic-sensitive-response'));
  const { client, result } = setup();
  await waitFor(() => expect(result.current.balanceUnavailable).toBe(true));
  expect(result.current.balance).toEqual([]); expect(result.current.accountData).toBeNull(); expect(mocks.success).not.toHaveBeenCalled();
  expect(client.getQueryState(['stellar', 'account', ownerA, keyA, 'balance'])?.error?.message).toBe('Balance unavailable');
});
it.each(['9'.repeat(400), '-1.0000000'])('rejects invalid balance strings without synthetic fallback (%#)', async amount => {
  mocks.load.mockResolvedValue(horizon(keyA, amount)); const { result } = setup();
  await waitFor(() => expect(result.current.balanceUnavailable).toBe(true)); expect(result.current.balance).toEqual([]);
});
it('rejects a Horizon response for another public key', async () => {
  mocks.load.mockResolvedValue(horizon(keyB)); const { result } = setup();
  await waitFor(() => expect(result.current.balanceUnavailable).toBe(true)); expect(result.current.accountData).toBeNull();
});
it('refresh invalidates the exact owner and public-key balance query', async () => {
  const { result, client } = await ready(); const invalidate = vi.spyOn(client, 'invalidateQueries');
  await act(async () => result.current.refreshBalance());
  expect(invalidate).toHaveBeenCalledWith({ queryKey: ['stellar', 'account', ownerA, keyA, 'balance'], exact: true });
  expect(mocks.load).toHaveBeenCalledTimes(2);
});
it('retained setup, fund and refresh handles cannot affect a different account', async () => {
  const { result, rerender, client } = await ready(); const old = result.current;
  mocks.auth = { user: { id: ownerB }, loading: false }; rerender(); await waitFor(() => expect(result.current.accountData?.account_id).toBe(keyB));
  const authCalls = mocks.getUser.mock.calls.length, invalidate = vi.spyOn(client, 'invalidateQueries');
  await act(async () => { await old.setupAccount(); await old.fundAccount(); await old.refreshBalance(); });
  expect(mocks.getUser).toHaveBeenCalledTimes(authCalls); expect(mocks.random).not.toHaveBeenCalled();
  expect(mocks.insert).not.toHaveBeenCalled(); expect(mocks.fetch).not.toHaveBeenCalled(); expect(invalidate).not.toHaveBeenCalled();
});
it('retained handles remain invalid after logout and login to the same owner', async () => {
  const { result, rerender } = await ready(); const old = result.current;
  mocks.auth = { user: null, loading: false }; rerender();
  mocks.auth = { user: { id: ownerA }, loading: false }; rerender();
  await act(async () => { await old.setupAccount(); await old.fundAccount(); });
  expect(mocks.random).not.toHaveBeenCalled(); expect(mocks.fetch).not.toHaveBeenCalled();
});
it('unmount invalidates retained actions before authentication and key generation', async () => {
  const { result, unmount } = await ready(); const old = result.current, calls = mocks.getUser.mock.calls.length; unmount();
  await act(async () => { await old.setupAccount(); await old.fundAccount(); await old.refreshBalance(); });
  expect(mocks.getUser).toHaveBeenCalledTimes(calls); expect(mocks.random).not.toHaveBeenCalled(); expect(mocks.fetch).not.toHaveBeenCalled();
});
it('setup stops after encryption when the owner changes', async () => {
  const { result, rerender } = await ready(); const encryption = deferred<string>(); mocks.encrypt.mockReturnValue(encryption.promise);
  let pending!: Promise<void>; act(() => { pending = result.current.setupAccount(); }); await waitFor(() => expect(mocks.encrypt).toHaveBeenCalled());
  mocks.auth = { user: { id: ownerB }, loading: false }; rerender(); await waitFor(() => expect(result.current.accountData?.account_id).toBe(keyB));
  await act(async () => { encryption.resolve('synthetic-ciphertext'); await pending; });
  expect(mocks.insert).not.toHaveBeenCalled(); expect(mocks.fetch).not.toHaveBeenCalled(); expect(mocks.error).not.toHaveBeenCalled(); expect(result.current.isSettingUp).toBe(false);
});
it('setup stops after an in-flight insert when the owner changes', async () => {
  const { result, rerender, client } = await ready(); const insert = deferred<{ data: Tables<'stellar_accounts'>; error: null }>(); mocks.insert.mockReturnValue(insert.promise);
  let pending!: Promise<void>; act(() => { pending = result.current.setupAccount(); }); await waitFor(() => expect(mocks.insert).toHaveBeenCalled());
  mocks.auth = { user: { id: ownerB }, loading: false }; rerender(); await waitFor(() => expect(result.current.accountData?.account_id).toBe(keyB));
  const invalidate = vi.spyOn(client, 'invalidateQueries');
  await act(async () => { insert.resolve({ data: row(ownerA, newKey), error: null }); await pending; });
  expect(mocks.fetch).not.toHaveBeenCalled(); expect(mocks.success).not.toHaveBeenCalled(); expect(invalidate).not.toHaveBeenCalled();
});
it('funding completion after account switch cannot notify or refresh the new account', async () => {
  const { result, rerender, client } = await ready(); const fetch = deferred<{ ok: boolean }>(); mocks.fetch.mockReturnValue(fetch.promise);
  let pending!: Promise<void>; act(() => { pending = result.current.fundAccount(); }); await waitFor(() => expect(mocks.fetch).toHaveBeenCalled());
  mocks.auth = { user: { id: ownerB }, loading: false }; rerender(); await waitFor(() => expect(result.current.accountData?.account_id).toBe(keyB));
  const invalidate = vi.spyOn(client, 'invalidateQueries');
  await act(async () => { fetch.resolve({ ok: true }); await pending; });
  expect(mocks.success).not.toHaveBeenCalled(); expect(invalidate).not.toHaveBeenCalled(); expect(result.current.isFunding).toBe(false);
});
it('setup keeps a persisted account visible even when testnet funding fails', async () => {
  const { result, client } = await ready(); const invalidate = vi.spyOn(client, 'invalidateQueries');
  mocks.insert.mockImplementation(async (value: { user_id: string; public_key: string }) => {
    mocks.read.mockResolvedValue({ data: [row(ownerA, newKey)], error: null }); return { data: row(value.user_id, value.public_key), error: null };
  });
  mocks.fetch.mockRejectedValue(new Error('synthetic-sensitive-response'));
  await act(async () => result.current.setupAccount());
  expect(mocks.insert).toHaveBeenCalledWith({ user_id: ownerA, public_key: newKey, encrypted_secret: 'synthetic-ciphertext' });
  expect(invalidate).toHaveBeenCalledWith({ queryKey: ['stellar', 'accounts', ownerA], exact: true });
  await waitFor(() => expect(result.current.publicKey).toBe(newKey));
  expect(mocks.error).toHaveBeenCalledWith('Account created, but testnet funding is unavailable.'); expect(mocks.success).not.toHaveBeenCalled();
});
it('successful testnet funding refreshes the matching balance and never claims a real payment', async () => {
  const { result, client } = await ready(); const invalidate = vi.spyOn(client, 'invalidateQueries');
  await act(async () => result.current.fundAccount());
  expect(mocks.fetch).toHaveBeenCalledWith(`https://friendbot.stellar.org?addr=${keyA}`);
  expect(invalidate).toHaveBeenCalledWith({ queryKey: ['stellar', 'account', ownerA, keyA, 'balance'], exact: true });
  expect(mocks.success).toHaveBeenCalledWith('Test funds added successfully.');
});
it('unimplemented sendPayment rejects explicitly without success or external effects', async () => {
  const { result } = await ready(); await expect(result.current.sendPayment({ amount: 1 })).rejects.toThrow('unavailable');
  expect(mocks.success).not.toHaveBeenCalled(); expect(mocks.fetch).not.toHaveBeenCalled(); expect(result.current.isSending).toBe(false);
});
