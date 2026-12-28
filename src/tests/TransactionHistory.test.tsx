import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

interface HistoryRow {
  id: string;
  transaction_type: 'sent' | 'received';
  amount: string;
  recipient_name: string | null;
  memo?: string;
}
interface HistoryView {
  transactions: HistoryRow[];
  isLoading: boolean;
  error: boolean;
  refetch: () => Promise<void>;
}
const mocks = vi.hoisted(() => ({ history: vi.fn<() => HistoryView>(), refresh: vi.fn<() => Promise<void>>(), haptic: vi.fn(), quote: { fiatRate: 1.2 as number | null, defaultFiat: 'USD' } }));
// Explicit factories prevent automock discovery from evaluating real service hooks.
vi.mock('@/hooks/useTransactionHistory', () => ({ useTransactionHistory: mocks.history }));
vi.mock('@/hooks/useFiatQuote', () => ({ useFiatQuote: () => mocks.quote }));
vi.mock('@/hooks/use-mobile', () => ({ useIsMobile: () => false }));
vi.mock('@/hooks/use-data-saver', () => ({ useDataSaverMode: () => ({ isLowEndDevice: false, isDataSaverEnabled: false }) }));
vi.mock('@/hooks/use-network-conditions', () => ({ useNetworkConditions: () => ({ isOnline: true, effectiveType: '4g' }) }));
vi.mock('@/hooks/use-network-aware-loading', () => ({ useNetworkAwareLoading: () => ({ imageQuality: 'high', loadingStrategy: 'lazy', getOptimizedImageSize: (width: number) => width }) }));
vi.mock('@/hooks/use-optimized-animations', () => ({ useOptimizedAnimations: () => ({ getItemVariants: vi.fn(), shouldAnimate: false, getTransition: vi.fn() }) }));
vi.mock('@/hooks/use-performance-metrics', () => ({ usePerformanceMetrics: () => ({ measureRenderTime: vi.fn() }) }));
vi.mock('@/lib/haptics', () => ({ hapticFeedback: mocks.haptic }));
vi.mock('@/utils/prefetch-utils', () => ({ prefetchResources: vi.fn(), hasGoodConnection: () => false }));
vi.mock('@/utils/transaction-cache', () => ({ transactionCache: {} }));
vi.mock('@/utils/storage-utils', () => ({ safeGetItem: vi.fn(), safeSetItem: vi.fn() }));
vi.mock('@/components/transaction/TransactionDetail', () => ({ TransactionDetail: () => null }));
vi.mock('@/components/transaction/TransactionList', () => ({ TransactionList: () => null }));
vi.mock('@/components/ui/virtualized-list', () => ({ VirtualizedList: () => null }));
vi.mock('@/components/ui/performance-info', () => ({ PerformanceInfo: () => null }));
vi.mock('@/components/ui/smart-skeleton', () => ({ SmartSkeleton: ({ count }: { count: number }) => <div role="status">Loading {count} transactions</div> }));
// Fail closed if the component's imports ever bypass the explicit hook boundaries.
vi.mock('@/integrations/supabase/client', () => { throw new Error('Real Supabase client must not load in this view test'); });
vi.mock('@/services/stellar/history', () => { throw new Error('Real history service must not load in this view test'); });
vi.mock('@/hooks/useTransactionSubmission', () => { throw new Error('Real submission hook must not load in this view test'); });
import { TransactionHistory } from '@/components/TransactionHistory';

const rows: HistoryRow[] = [
  { id: 'tx-sent', transaction_type: 'sent', amount: '250', recipient_name: 'Example sender', memo: 'Rent' },
  { id: 'tx-received', transaction_type: 'received', amount: '100', recipient_name: 'Example recipient' },
];
let state: HistoryView;
function page() { return render(<MemoryRouter><TransactionHistory /></MemoryRouter>); }
beforeEach(() => {
  vi.clearAllMocks();
  mocks.refresh.mockResolvedValue(undefined);
  state = { transactions: rows, isLoading: false, error: false, refetch: mocks.refresh };
  mocks.quote.fiatRate = 1.2;
  mocks.history.mockImplementation(() => state);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('isolated transaction history view', () => {
  it('renders supplied rows with signed converted amounts', () => {
    page();
    expect(screen.getByText('Transaction History')).toBeInTheDocument();
    expect(screen.getByText('Example sender')).toBeInTheDocument();
    expect(screen.getByText('Example recipient')).toBeInTheDocument();
    expect(screen.getByText('-300.00 USD')).toBeInTheDocument();
    expect(screen.getByText('+120.00 USD')).toBeInTheDocument();
  });
  it('shows the requested loading placeholder instead of rows', () => {
    state.isLoading = true; page();
    expect(screen.getByRole('status')).toHaveTextContent('Loading 5 transactions');
    expect(screen.queryByText('Example sender')).not.toBeInTheDocument();
  });
  it('shows the current error state and retries the supplied refresh callback', async () => {
    state.error = true; page();
    expect(screen.getByText('Error loading transactions')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(mocks.refresh).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(mocks.haptic).toHaveBeenCalledWith('success'));
    expect(screen.queryByText('Example sender')).not.toBeInTheDocument();
  });
  it('contains a rejected retry without claiming success', async () => {
    mocks.refresh.mockRejectedValue(new Error('offline')); state.error = true; page();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(mocks.haptic).toHaveBeenCalledWith('error'));
    expect(mocks.haptic).not.toHaveBeenCalledWith('success');
    expect(screen.getByText('Error loading transactions')).toBeInTheDocument();
  });
  it('shows the current empty state', () => {
    state.transactions = []; page();
    expect(screen.getByText('No transactions found')).toBeInTheDocument();
  });
  it('uses the unknown-recipient fallback for an unnamed row', () => {
    state.transactions = [{ ...rows[0], recipient_name: null }]; page();
    expect(screen.getByText('Unknown')).toBeInTheDocument();
  });
  it.each([null, NaN])('does not display converted amounts with unavailable rate %s', rate => {
    mocks.quote.fiatRate = rate; page();
    expect(screen.getAllByText('Loading... USD')).toHaveLength(2);
    expect(screen.queryByText('-300.00 USD')).not.toBeInTheDocument();
  });
  it('marks an invalid supplied amount as invalid data', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    state.transactions = [{ ...rows[0], amount: 'invalid' }]; page();
    expect(screen.getByText('Invalid Data USD')).toBeInTheDocument();
  });
});
