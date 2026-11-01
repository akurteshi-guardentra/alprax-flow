import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StrictMode } from 'react';
const mocks = vi.hoisted(() => ({
  auth: { user: { id: 'A' } as { id: string } | null, loading: false },
  getUser: vi.fn(), from: vi.fn(), select: vi.fn(), eq: vi.fn(), order: vi.fn(), limit: vi.fn(),
}));
vi.mock('@supabase/supabase-js', () => { throw new Error('Real SDK forbidden'); });
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => mocks.auth }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { auth: { getUser: mocks.getUser }, from: mocks.from } }));
import { ProfileTransactions } from '@/components/profile/ProfileTransactions';
const row = (overrides: Record<string, unknown> = {}) => ({ id: 'tx-A', user_id: 'A', amount: 12, transaction_type: 'sent', from_asset: 'USD', to_asset: 'EUR', status: 'pending', created_at: '2026-01-01T00:00:00Z', recipient_name: 'Recipient A', memo: null, ...overrides });
const authResult = (id = 'A') => ({ data: { user: { id } }, error: null });
const deferred = <T,>() => { let resolve!: (value: T) => void; const promise = new Promise<T>(r => { resolve = r; }); return { promise, resolve }; };
async function mount() { const view = render(<ProfileTransactions />); await act(async () => {}); return view; }
beforeEach(() => {
  vi.clearAllMocks(); mocks.auth = { user: { id: 'A' }, loading: false }; mocks.getUser.mockResolvedValue(authResult());
  mocks.from.mockReturnValue({ select: mocks.select }); mocks.select.mockReturnValue({ eq: mocks.eq }); mocks.eq.mockReturnValue({ order: mocks.order }); mocks.order.mockReturnValue({ limit: mocks.limit }); mocks.limit.mockResolvedValue({ data: [row()], error: null });
  vi.stubGlobal('fetch', vi.fn(() => { throw new Error('Network forbidden'); }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
describe('profile history owner and evidence boundary', () => {
  it.each([
    { data: { user: { id: 'B' } }, error: null },
    { data: { user: { id: 'A' } }, error: { message: 'private' } },
  ])('does not publish rows when final verified identity fails %#', async result => {
    mocks.getUser.mockResolvedValueOnce(authResult()).mockResolvedValueOnce(result); await mount();
    expect(screen.getByRole('alert')).toBeTruthy(); expect(screen.queryByText(/Recipient A/)).toBeNull();
  });
  it('ignores final verification after unmount', async () => {
    const pending = deferred<ReturnType<typeof authResult>>(); mocks.getUser.mockResolvedValueOnce(authResult()).mockReturnValueOnce(pending.promise);
    const view = await mount(); view.unmount(); await act(async () => pending.resolve(authResult())); expect(screen.queryByText(/Recipient A/)).toBeNull();
  });
  it.each([[row({ id: '' })], [row(), row()]])('rejects empty or duplicated identifiers %#', async data => {
    mocks.limit.mockResolvedValue({ data, error: null }); await mount(); expect(screen.getByRole('alert')).toBeTruthy();
  });

  it('reads only the verified owner and displays recorded source unit', async () => {
    await mount(); expect(mocks.eq).toHaveBeenCalledWith('user_id', 'A'); expect(mocks.limit).toHaveBeenCalledWith(10);
    expect(screen.getByText('-12 USD')).toBeTruthy(); expect(screen.queryByText(/XLM/)).toBeNull(); expect(screen.getByText('Sent to Recipient A')).toBeTruthy();
  });
  it.each(['B', null])('rejects mismatched or absent verified owner %s', async id => {
    mocks.getUser.mockResolvedValue({ data: { user: id ? { id } : null }, error: null }); await mount(); expect(mocks.from).not.toHaveBeenCalled(); expect(screen.getByRole('alert')).toBeTruthy(); expect(screen.queryByText('No transactions yet')).toBeNull();
  });
  it('rejects auth errors even with matching user', async () => {
    mocks.getUser.mockResolvedValue({ ...authResult(), error: { message: 'private' } }); await mount(); expect(mocks.from).not.toHaveBeenCalled(); expect(screen.getByRole('alert').textContent).not.toContain('private');
  });
  it('distinguishes failed reads from empty success and allows retry', async () => {
    mocks.limit.mockResolvedValueOnce({ data: null, error: { message: 'private' } }).mockResolvedValueOnce({ data: [], error: null }); await mount();
    expect(screen.queryByText('No transactions yet')).toBeNull(); await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Try again' })));
    expect(screen.getByText('No transactions yet')).toBeTruthy(); expect(mocks.getUser).toHaveBeenCalledTimes(3);
  });
  it('rejects foreign rows rather than presenting them', async () => {
    mocks.limit.mockResolvedValue({ data: [row({ user_id: 'B' })], error: null }); await mount(); expect(screen.getByRole('alert')).toBeTruthy(); expect(screen.queryByText('Sent to Recipient A')).toBeNull();
  });
  it('ignores delayed authentication after owner switch', async () => {
    const pending = deferred<ReturnType<typeof authResult>>(); mocks.getUser.mockReturnValueOnce(pending.promise).mockResolvedValue(authResult('B')); const view = await mount();
    mocks.auth.user = { id: 'B' }; mocks.limit.mockResolvedValue({ data: [], error: null }); await act(async () => view.rerender(<ProfileTransactions />));
    await act(async () => pending.resolve(authResult())); expect(mocks.eq).toHaveBeenCalledTimes(1); expect(mocks.eq).toHaveBeenCalledWith('user_id', 'B');
  });
  it('hides existing A rows immediately and ignores late A results across ABA', async () => {
    const view = await mount(); const pending = deferred<{ data: ReturnType<typeof row>[]; error: null }>();
    mocks.auth.user = { id: 'B' }; mocks.getUser.mockResolvedValue(authResult('B')); mocks.limit.mockReturnValueOnce(pending.promise);
    await act(async () => view.rerender(<ProfileTransactions />)); expect(screen.queryByText('Sent to Recipient A')).toBeNull();
    mocks.auth.user = { id: 'A' }; mocks.getUser.mockResolvedValue(authResult()); mocks.limit.mockResolvedValue({ data: [row({ recipient_name: 'Current A' })], error: null });
    await act(async () => view.rerender(<ProfileTransactions />)); await act(async () => pending.resolve({ data: [row({ user_id: 'B', recipient_name: 'Late B' })], error: null }));
    expect(screen.getByText('Sent to Current A')).toBeTruthy(); expect(screen.queryByText(/Late B/)).toBeNull();
  });
  it('hides history on logout/loading without starting reads', async () => {
    const view = await mount(); mocks.auth.loading = true; await act(async () => view.rerender(<ProfileTransactions />)); expect(screen.queryByText(/Recipient A/)).toBeNull();
    mocks.auth = { user: null, loading: false }; await act(async () => view.rerender(<ProfileTransactions />)); expect(screen.getByRole('alert')).toBeTruthy(); expect(mocks.getUser).toHaveBeenCalledTimes(2);
  });
  it('ignores a late read after unmount', async () => {
    const pending = deferred<{ data: ReturnType<typeof row>[]; error: null }>(); mocks.limit.mockReturnValue(pending.promise); const view = await mount(); view.unmount();
    await act(async () => pending.resolve({ data: [row()], error: null })); expect(screen.queryByText(/Recipient A/)).toBeNull();
  });
  it('suppresses the discarded StrictMode auth request', async () => {
    const pending = deferred<ReturnType<typeof authResult>>(); mocks.getUser.mockReturnValueOnce(pending.promise).mockResolvedValue(authResult());
    render(<StrictMode><ProfileTransactions /></StrictMode>); await act(async () => {}); await act(async () => pending.resolve(authResult())); expect(mocks.from).toHaveBeenCalledOnce();
  });
  it.each(['payment', 'funding', 'unknown'])('renders unknown direction %s without invented incoming sign', async transaction_type => {
    mocks.limit.mockResolvedValue({ data: [row({ transaction_type })], error: null }); await mount();
    expect(screen.getByText('12 USD')).toBeTruthy(); expect(screen.getByText('Transaction Recipient A')).toBeTruthy(); expect(screen.queryByText(/Received from/)).toBeNull();
  });
  it('preserves explicit received direction and zero', async () => {
    mocks.limit.mockResolvedValue({ data: [row({ transaction_type: 'received', amount: 0, from_asset: 'XLM' })], error: null }); await mount(); expect(screen.getByText('+0 XLM')).toBeTruthy();
  });
  it.each([-1, NaN, Infinity, '12', null])('does not invent a numeric amount for %s', async amount => {
    mocks.limit.mockResolvedValue({ data: [row({ amount })], error: null }); await mount(); expect(screen.getByText('Amount unavailable')).toBeTruthy();
  });
  it.each(['', null, 'USD bad', '<html>'])('does not invent XLM for missing or malformed unit %s', async from_asset => {
    mocks.limit.mockResolvedValue({ data: [row({ from_asset })], error: null }); await mount(); expect(screen.getByText('-12 (unit unavailable)')).toBeTruthy(); expect(screen.queryByText(/XLM/)).toBeNull();
  });
  it('does not turn missing status/date into completion evidence', async () => {
    mocks.limit.mockResolvedValue({ data: [row({ status: null, created_at: 'invalid' })], error: null }); await mount(); expect(screen.getByText('unknown')).toBeTruthy(); expect(screen.getByText('Date unavailable')).toBeTruthy();
  });
});
