import type { ReactNode } from 'react';
import { act, cleanup, renderHook } from '@testing-library/react';
import { focusManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

/** Counts what an open Home asks our server and the public ledger for. */
const m = vi.hoisted(() => ({ asked: [] as string[], payments: 'one' as string | undefined }));
const KEY = vi.hoisted(() => 'GAWUXR7RJMKCK4INF4PGRSSRH6DM46RZQGFDQ774D4JHBVLUJGDKKXOH');
vi.mock('@/contexts/AuthContext', () => { const auth = { user: { id: 'A' }, loading: false }; return { useAuth: () => auth }; });
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/services/stellar/euro-config', () => ({ eurosEnabled: true, euroIssuer: KEY }));
vi.mock('@/integrations/supabase/client', () => {
  const account = { user_id: 'A', public_key: KEY, created_at: '2026-12-01' };
  const answer = (name: string, data: unknown) => {
    m.asked.push(name);
    const result = Promise.resolve({ data, error: null });
    return Object.assign(result, { abortSignal: () => result });
  };
  return { supabase: {
    auth: { getUser: () => answer('server: who', { user: { id: 'A' } }) },
    rpc: (name: string) => answer(`server: ${name}`, name === 'my_notices' ? { unread: 0, off: [], notices: [], payments: m.payments } : []),
    from: (table: string) => {
      const one = () => answer(`server: ${table}`, table === 'profiles' ? { user_account_id: 'ALF-1' } : account);
      const chain = { select: () => chain, eq: () => chain, order: () => chain, limit: () => chain, maybeSingle: one,
        then: (done: (value: unknown) => unknown) => answer(`server: ${table}`, table === 'stellar_accounts' ? [account] : []).then(done) };
      return chain;
    },
  } };
});
import { useNotices } from '@/hooks/useNotices';
import { useTransactionHistory } from '@/hooks/useTransactionHistory';
import { useUserAccount } from '@/hooks/useUserAccount';

const MINUTE = 60_000;
let client: QueryClient;
const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
const pass = (time: number) => act(() => vi.advanceTimersByTimeAsync(time));
const openHome = async () => {
  const view = renderHook(() => { useNotices({ watch: true }); return { account: useUserAccount(), history: useTransactionHistory() }; }, { wrapper });
  await pass(1_000);
  expect(view.result.current.account.balance).toBe(250);
  expect(view.result.current.history.error).toBe(false);
  m.asked = [];
  return view;
};
const count = (start: string) => m.asked.filter(name => name.startsWith(start)).length;

beforeEach(() => {
  vi.useFakeTimers();
  m.asked = []; m.payments = 'one';
  client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 5 * MINUTE, refetchOnWindowFocus: false } } });
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    m.asked.push(`ledger: ${String(url).includes('/payments') ? 'payments' : 'account'}`);
    return Response.json({ id: KEY, account_id: KEY, sequence: '1', subentry_count: 1, thresholds: {}, flags: {}, signers: [{ key: KEY }], _embedded: { records: [] },
      balances: [{ asset_type: 'credit_alphanum4', asset_code: 'EUR', asset_issuer: KEY, balance: '250.0000000', is_authorized: true }] });
  }));
});
afterEach(() => { focusManager.setFocused(undefined); cleanup(); client.clear(); vi.unstubAllGlobals(); vi.useRealTimers(); });

it('asks one question a minute while nothing happens, and leaves the ledger alone', async () => {
  await openHome();
  await pass(4 * MINUTE);
  expect(m.asked).toEqual(Array(4).fill('server: my_notices'));
});

it('reads the balance and the history once more, as soon as it hears of a payment', async () => {
  await openHome();
  m.payments = 'two';
  await pass(MINUTE);
  expect(m.asked.filter(name => name.startsWith('ledger')).sort()).toEqual(['ledger: account', 'ledger: payments']);
  m.asked = [];
  await pass(MINUTE);
  expect(m.asked).toEqual(['server: my_notices']);
});

it('still looks at the ledger every five minutes, also when the server does not tell about payments', async () => {
  m.payments = undefined;
  await openHome();
  await pass(60 * MINUTE);
  expect(count('ledger')).toBe(24);
  // Before, an hour took 1,380 requests to the server and 360 to the ledger.
  expect(count('server')).toBeLessThanOrEqual(144);
});

it('asks nothing in the background, and asks at once when the person comes back', async () => {
  await openHome();
  act(() => focusManager.setFocused(false));
  await pass(10 * MINUTE);
  expect(m.asked).toEqual([]);
  m.payments = 'two';
  act(() => focusManager.setFocused(true));
  await pass(1_000);
  expect(m.asked[0]).toBe('server: my_notices');
  expect(count('ledger')).toBe(2);
});

it('tries again within a minute after the ledger could not answer', async () => {
  const view = await openHome();
  const works = vi.mocked(fetch).getMockImplementation()!;
  vi.mocked(fetch).mockRejectedValue(new Error('offline'));
  await pass(5 * MINUTE + 5_000); // The history asks twice more before it gives up.
  expect(view.result.current.history.error).toBe(true);
  vi.mocked(fetch).mockImplementation(works);
  await pass(MINUTE + 1_000);
  expect(view.result.current.history.error).toBe(false);
  expect(view.result.current.account.error).toBeNull();
});
