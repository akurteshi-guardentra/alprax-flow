import { StrictMode, type PropsWithChildren } from 'react';
import { cleanup, renderHook, waitFor } from '@testing-library/react';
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
let client: QueryClient;
const wrapper = ({ children }: PropsWithChildren) => <StrictMode><QueryClientProvider client={client}>{children}</QueryClientProvider></StrictMode>;
beforeEach(() => {
  vi.clearAllMocks(); mocks.user = { id: 'A' }; mocks.history.mockResolvedValue([]);
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  vi.stubGlobal('fetch', vi.fn());
});
afterEach(() => { cleanup(); client.clear(); vi.unstubAllGlobals(); });
describe('history', () => {
  it('reads owned payments without asking for a price or importing submission or security state', async () => {
    const paid = { id: 'one', from_asset: 'EUR' };
    mocks.history.mockResolvedValue([paid, { id: 'before the euros', from_asset: 'XLM' }]);
    const { result } = renderHook(useTransactionHistory, { wrapper });
    await waitFor(() => expect(result.current.transactions).toEqual([paid]));
    expect(mocks.history).toHaveBeenCalledWith('synthetic-key', 'A');
    expect(fetch).not.toHaveBeenCalled();
  });
});
