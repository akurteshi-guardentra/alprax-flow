import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { PropsWithChildren, HTMLAttributes } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ auth: { user: { id: 'A' } as { id: string } | null, loading: false }, getUser: vi.fn(), getSession: vi.fn(), from: vi.fn(), readSelect: vi.fn(), readEq: vi.fn(), order: vi.fn(), update: vi.fn(), writeEq: vi.fn(), writeSelect: vi.fn(), single: vi.fn(), success: vi.fn(), error: vi.fn() }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => mocks.auth }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { auth: { getUser: mocks.getUser, getSession: mocks.getSession }, from: mocks.from } }));
vi.mock('@supabase/supabase-js', () => { throw new Error('Real SDK forbidden'); });
vi.mock('sonner', () => ({ toast: { success: mocks.success, error: mocks.error } }));
vi.mock('react-router-dom', () => ({ useNavigate: () => vi.fn() }));
vi.mock('@/components/ui/back-button', () => ({ BackButton: () => <button>Back</button> }));
vi.mock('react-markdown', () => ({ default: () => null }));
vi.mock('framer-motion', async () => {
  const { forwardRef } = await import('react');
  return { AnimatePresence: ({ children }: PropsWithChildren) => <>{children}</>, motion: { div: forwardRef<HTMLDivElement, HTMLAttributes<HTMLDivElement>>(({ children, className }, ref) => <div ref={ref} className={className}>{children}</div>) } };
});
import { useAutoPayRules } from '@/hooks/useAutoPayRules';
import AutoPay from '@/pages/AutoPay';
const row = (owner = 'A', overrides: Record<string, unknown> = {}) => ({ id: `rule-${owner}`, user_id: owner, is_active: true, rule_name: `Private ${owner}`, rule_type: 'scheduled', action_config: { amount: 50, currency: 'USD', recipient_email: 'contact@example.com' }, trigger_config: { frequency: 'weekly' }, execution_count: 0, next_trigger_at: null, ...overrides });
const auth = (id = 'A') => ({ data: { user: { id } }, error: null });
const deferred = <T,>() => { let resolve!: (value: T) => void; const promise = new Promise<T>(r => { resolve = r; }); return { promise, resolve }; };
const originalScroll = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollTo');
let client: QueryClient;
const wrapper = ({ children }: PropsWithChildren) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
async function loaded() { const view = renderHook(useAutoPayRules, { wrapper }); await waitFor(() => expect(view.result.current.rules).toHaveLength(1)); return view; }
beforeEach(() => {
  Object.defineProperty(HTMLElement.prototype, 'scrollTo', { configurable: true, value: vi.fn() });
  vi.clearAllMocks(); client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false } } });
  mocks.auth = { user: { id: 'A' }, loading: false }; mocks.getUser.mockResolvedValue(auth()); mocks.getSession.mockImplementation(() => { throw new Error('Chat auth forbidden'); });
  const read = { eq: mocks.readEq, order: mocks.order }; mocks.readSelect.mockReturnValue(read); mocks.readEq.mockReturnValue(read); mocks.order.mockResolvedValue({ data: [row()], error: null });
  const write = { eq: mocks.writeEq, select: mocks.writeSelect }; mocks.update.mockReturnValue(write); mocks.writeEq.mockReturnValue(write); mocks.writeSelect.mockReturnValue({ maybeSingle: mocks.single }); mocks.single.mockResolvedValue({ data: { id: 'rule-A', user_id: 'A', is_active: false }, error: null });
  mocks.from.mockReturnValue({ select: mocks.readSelect, update: mocks.update });
  vi.stubGlobal('fetch', vi.fn(() => { throw new Error('Network/chat forbidden'); }));
});
afterEach(() => { cleanup(); client.clear(); vi.unstubAllGlobals(); if (originalScroll) Object.defineProperty(HTMLElement.prototype, 'scrollTo', originalScroll); else Reflect.deleteProperty(HTMLElement.prototype, 'scrollTo'); });
describe('AutoPay rule account boundary', () => {
  it.each([{ data: { user: { id: 'B' } }, error: null }, { ...auth(), error: { message: 'private' } }])('rejects mutation authentication failure before any write %#', async result => {
    const view = await loaded(); mocks.getUser.mockResolvedValue(result); await act(async () => { expect(await view.result.current.deactivateRule('rule-A')).toBe(false); }); expect(mocks.update).not.toHaveBeenCalled(); expect(mocks.success).not.toHaveBeenCalled();
  });
  it('suppresses mutation success if SDK identity changes before final verification', async () => {
    const view = await loaded(); mocks.getUser.mockResolvedValueOnce(auth()).mockResolvedValueOnce(auth('B')); const invalidate = vi.spyOn(client, 'invalidateQueries');
    await act(async () => { expect(await view.result.current.deactivateRule('rule-A')).toBe(false); }); expect(mocks.update).toHaveBeenCalledOnce(); expect(invalidate).not.toHaveBeenCalled(); expect(mocks.success).not.toHaveBeenCalled();
  });
  it.each([[row('B')], [row(), row()]])('rejects foreign or duplicate read records %#', async data => {
    mocks.order.mockResolvedValue({ data, error: null }); const view = renderHook(useAutoPayRules, { wrapper }); await waitFor(() => expect(view.result.current.error).toBe(true)); expect(view.result.current.rules).toEqual([]);
  });

  it('reads only verified owner and active records with projected configuration', async () => {
    const view = await loaded(); expect(mocks.readEq).toHaveBeenCalledWith('user_id', 'A'); expect(mocks.readEq).toHaveBeenCalledWith('is_active', true);
    expect(view.result.current.rules[0]).toMatchObject({ amount: 50, currency: 'USD', executionCount: 0 }); expect(client.getQueryData(['payment-rules', 'A'])).toBeTruthy();
  });
  it('never shows global/A cache while switching to B', async () => {
    client.setQueryData(['payment-rules'], [row()]); const view = await loaded(); const pending = deferred<{ data: ReturnType<typeof row>[]; error: null }>();
    mocks.auth.user = { id: 'B' }; mocks.getUser.mockResolvedValue(auth('B')); mocks.order.mockReturnValue(pending.promise); view.rerender(); expect(view.result.current.rules).toEqual([]);
    await act(async () => pending.resolve({ data: [row('B')], error: null })); await waitFor(() => expect(view.result.current.rules[0]?.name).toBe('Private B'));
  });
  it.each([{ data: { user: { id: 'B' } }, error: null }, { ...auth(), error: { message: 'private' } }])('rejects initial verified identity failure %#', async result => {
    mocks.getUser.mockResolvedValue(result); const view = renderHook(useAutoPayRules, { wrapper }); await waitFor(() => expect(view.result.current.error).toBe(true)); expect(mocks.from).not.toHaveBeenCalled();
  });
  it('rejects final identity failure before publishing data', async () => {
    mocks.getUser.mockResolvedValueOnce(auth()).mockResolvedValue(auth('B')); const view = renderHook(useAutoPayRules, { wrapper }); await waitFor(() => expect(view.result.current.error).toBe(true)); expect(view.result.current.rules).toEqual([]);
  });
  it('disables only a confirmed originating-owner row and invalidates exactly its cache', async () => {
    const view = await loaded(); const invalidate = vi.spyOn(client, 'invalidateQueries'); await act(async () => { expect(await view.result.current.deactivateRule('rule-A')).toBe(true); });
    expect(mocks.update).toHaveBeenCalledWith({ is_active: false }); expect(mocks.writeEq).toHaveBeenCalledWith('user_id', 'A'); expect(mocks.writeEq).toHaveBeenCalledWith('id', 'rule-A');
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['payment-rules', 'A'], exact: true }); expect(mocks.success).toHaveBeenCalledWith('Rule disabled');
  });
  it.each([{ data: null, error: null }, { data: { id: 'rule-A', user_id: 'B', is_active: false }, error: null }, { data: { id: 'rule-A', user_id: 'A', is_active: true }, error: null }, { data: null, error: { message: 'private' } }])('does not claim success for an unconfirmed update %#', async result => {
    const view = await loaded(); mocks.single.mockResolvedValue(result); await act(async () => { expect(await view.result.current.deactivateRule('rule-A')).toBe(false); }); expect(mocks.success).not.toHaveBeenCalled(); expect(mocks.error).toHaveBeenCalledWith('Failed to disable rule');
  });
  it('rejects stale action/refetch handles after A to B to A and unknown IDs', async () => {
    const view = await loaded(); const old = view.result.current;
    mocks.auth.user = { id: 'B' }; mocks.getUser.mockResolvedValue(auth('B')); mocks.order.mockResolvedValue({ data: [row('B')], error: null }); view.rerender(); await waitFor(() => expect(view.result.current.rules[0]?.id).toBe('rule-B'));
    mocks.auth.user = { id: 'A' }; mocks.getUser.mockResolvedValue(auth()); mocks.order.mockResolvedValue({ data: [row()], error: null }); view.rerender(); await waitFor(() => expect(view.result.current.rules[0]?.id).toBe('rule-A'));
    mocks.getUser.mockClear(); await act(async () => { expect(await old.deactivateRule('rule-A')).toBe(false); await old.refetchRules(); expect(await view.result.current.deactivateRule('foreign')).toBe(false); }); expect(mocks.update).not.toHaveBeenCalled(); expect(mocks.getUser).not.toHaveBeenCalled();
  });
  it('blocks delayed auth after owner switch from starting mutation', async () => {
    const view = await loaded(); const pending = deferred<ReturnType<typeof auth>>(); mocks.getUser.mockReturnValueOnce(pending.promise); let action!: Promise<boolean>;
    act(() => { action = view.result.current.deactivateRule('rule-A'); }); mocks.auth.user = null; view.rerender(); await act(async () => { pending.resolve(auth()); expect(await action).toBe(false); }); expect(mocks.update).not.toHaveBeenCalled(); expect(mocks.error).not.toHaveBeenCalled();
  });
  it('blocks duplicate clicks and suppresses late update feedback after unmount', async () => {
    const view = await loaded(); const pending = deferred<{ data: { id: string; user_id: string; is_active: boolean }; error: null }>(); mocks.single.mockReturnValue(pending.promise); let action!: Promise<boolean>;
    await act(async () => { action = view.result.current.deactivateRule('rule-A'); expect(await view.result.current.deactivateRule('rule-A')).toBe(false); }); expect(mocks.update).toHaveBeenCalledOnce(); view.unmount();
    await act(async () => { pending.resolve({ data: { id: 'rule-A', user_id: 'A', is_active: false }, error: null }); expect(await action).toBe(false); }); expect(mocks.success).not.toHaveBeenCalled(); expect(mocks.error).not.toHaveBeenCalled();
  });
  it('hides rows on auth loading/logout and stops retained operations', async () => {
    const view = await loaded(); const old = view.result.current; mocks.auth.loading = true; view.rerender(); expect(view.result.current.rules).toEqual([]); expect(view.result.current.isLoading).toBe(true);
    mocks.auth = { user: null, loading: false }; view.rerender(); await act(async () => { expect(await old.deactivateRule('rule-A')).toBe(false); }); expect(mocks.update).not.toHaveBeenCalled();
  });
  it('projects malformed JSON to unavailable instead of raw React values', async () => {
    mocks.order.mockResolvedValue({ data: [row('A', { action_config: { amount: '50', currency: {}, recipient_email: [] }, trigger_config: ['weekly'], execution_count: -1, next_trigger_at: 'bad' })], error: null }); const view = await loaded();
    expect(view.result.current.rules[0]).toMatchObject({ amount: null, currency: null, recipientEmail: null, frequency: null, executionCount: null, nextTriggerAt: null });
  });
  it('shows unavailable rules in the real page without starting chat', async () => {
    mocks.order.mockResolvedValue({ data: null, error: { message: 'private' } }); render(<AutoPay />, { wrapper }); fireEvent.click(screen.getByRole('button', { name: /Rules/ }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('Rules unavailable')); expect(screen.queryByText('No active rules')).toBeNull(); expect(mocks.getSession).not.toHaveBeenCalled(); expect(fetch).not.toHaveBeenCalled();
  });
  it('shows explicit configuration placeholders in the real rules view', async () => {
    mocks.order.mockResolvedValue({ data: [row('A', { action_config: null, trigger_config: true, execution_count: NaN })], error: null }); render(<AutoPay />, { wrapper }); fireEvent.click(screen.getByRole('button', { name: /Rules/ }));
    await waitFor(() => expect(screen.getByText(/Amount unavailable/)).toBeTruthy()); expect(screen.getByText('Execution count: unavailable')).toBeTruthy(); expect(screen.getByRole('button', { name: 'Disable rule' })).toBeTruthy(); expect(fetch).not.toHaveBeenCalled();
  });
});
