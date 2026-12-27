import { StrictMode, type PropsWithChildren } from 'react';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ history: vi.fn(), user: { id: 'A' } as { id: string } | null }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: mocks.user, loading: false }) }));
vi.mock('@/hooks/useStellarAccount', () => ({ useStellarAccount: () => ({ publicKey: 'synthetic-key' }) }));
vi.mock('@/services/stellar/history', () => ({ getEnhancedTransactionHistory: mocks.history }));
vi.mock('@/hooks/useTransactionSubmission', () => { throw new Error('History must not import submission'); });
vi.mock('@/hooks/useTransactions', () => { throw new Error('Submission transaction state forbidden'); });
vi.mock('@/hooks/useSecurityAnalysis', () => { throw new Error('Security analysis forbidden'); });
vi.mock('@/services/EnhancedPaymentService', () => { throw new Error('Payment execution forbidden'); });
vi.mock('@/integrations/supabase/client', () => { throw new Error('Real client forbidden'); });
vi.mock('@stellar/stellar-sdk', () => { throw new Error('Real SDK forbidden'); });
import { useTransactionHistory } from '@/hooks/useTransactionHistory';
const deferred = <T,>() => { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { promise, resolve }; };
const response = (rate: unknown, ok = true) => ({ ok, json: vi.fn(async () => ({ stellar: { eur: rate } })) }) as unknown as Response;
let client: QueryClient;
const wrapper = ({ children }: PropsWithChildren) => <StrictMode><QueryClientProvider client={client}>{children}</QueryClientProvider></StrictMode>;
beforeEach(() => {
  vi.clearAllMocks(); mocks.user = { id: 'A' }; mocks.history.mockResolvedValue([]);
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response(2)));
});
afterEach(() => { cleanup(); client.clear(); vi.unstubAllGlobals(); });
describe('history quote dependency boundary', () => {
  it('reads a display quote and owned history without importing submission or security state', async () => {
    const { result } = renderHook(useTransactionHistory, { wrapper });
    await waitFor(() => expect(result.current.fiatRate).toBe(2));
    expect(result.current.defaultFiat).toBe('EUR'); expect(mocks.history).toHaveBeenCalledWith('synthetic-key', 'A');
    for (const [url, options] of vi.mocked(fetch).mock.calls) {
      expect(url).toBe('https://api.coingecko.com/api/v3/simple/price?ids=stellar&vs_currencies=eur,usd,gbp'); expect(options?.signal).toBeInstanceOf(AbortSignal);
    }
  });
  it('keeps malformed quotes unavailable without hiding successfully loaded empty history', async () => {
    vi.mocked(fetch).mockResolvedValue(response('2'));
    const { result } = renderHook(useTransactionHistory, { wrapper });
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.fiatRate).toBe(0); expect(result.current.transactions).toEqual([]); expect(result.current.error).toBe(false);
  });
  it('ignores the superseded StrictMode quote and aborts both owned lifetimes', async () => {
    const old = deferred<Response>(); vi.mocked(fetch).mockReturnValueOnce(old.promise).mockResolvedValue(response(3));
    const { result, unmount } = renderHook(useTransactionHistory, { wrapper }); await waitFor(() => expect(result.current.fiatRate).toBe(3));
    expect(vi.mocked(fetch).mock.calls[0][1]?.signal?.aborted).toBe(true);
    await act(async () => old.resolve(response(99))); expect(result.current.fiatRate).toBe(3);
    unmount(); expect(vi.mocked(fetch).mock.calls[1][1]?.signal?.aborted).toBe(true);
  });
});
