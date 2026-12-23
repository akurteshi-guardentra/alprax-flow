import { StrictMode } from 'react';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ add: vi.fn(), refresh: vi.fn(), security: { status: null, threatLevel: 'low' }, effect: vi.fn() }));
vi.mock('@/hooks/useTransactions', () => ({ useTransactions: () => ({ addTransaction: mocks.add, isAdding: false }) }));
vi.mock('@/hooks/useStellarAccount', () => ({ useStellarAccount: () => ({ isSending: false, balance: null, refreshBalance: mocks.refresh }) }));
vi.mock('@/hooks/useSecurityAnalysis', () => ({ useSecurityAnalysis: () => ({ securityResult: mocks.security, isAnalyzing: false }) }));
vi.mock('sonner', () => ({ toast: { info: mocks.effect, error: mocks.effect, loading: mocks.effect, dismiss: mocks.effect } }));
vi.mock('@/lib/haptics', () => ({ hapticFeedback: mocks.effect }));
vi.mock('@/services/UserProfileService', () => ({ UserProfileService: {} }));
vi.mock('@/lib/stellar/payment', () => ({ sendPayment: mocks.effect }));
vi.mock('@/services/EnhancedPaymentService', () => ({ EnhancedPaymentService: { executePayment: mocks.effect } }));
vi.mock('@/integrations/supabase/client', () => { throw new Error('Real client forbidden'); });
vi.mock('@stellar/stellar-sdk', () => { throw new Error('Real SDK forbidden'); });
import { useTransactionSubmission } from '@/hooks/useTransactionSubmission';
const deferred = <T,>() => { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { promise, resolve }; };
const response = (data: unknown, ok = true) => ({ ok, json: vi.fn(async () => data) });
beforeEach(() => { vi.clearAllMocks(); vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response({ stellar: { eur: 2 } }))); });
afterEach(() => { cleanup(); expect(mocks.effect).not.toHaveBeenCalled(); expect(mocks.add).not.toHaveBeenCalled(); expect(mocks.refresh).not.toHaveBeenCalled(); vi.unstubAllGlobals(); });
async function ready() { const view = renderHook(useTransactionSubmission); await waitFor(() => expect(view.result.current.fiatRate).toBe(2)); return view; }

describe('fiat display quote and conversion boundary', () => {
  it.each([null, [], {}, { stellar: [] }, { stellar: { eur: '2' } }, { stellar: { eur: 0 } }, { stellar: { eur: -1 } }, { stellar: { eur: Infinity } }, { stellar: { eur: NaN } }])('leaves malformed quote unavailable %j', async data => {
    vi.mocked(fetch).mockResolvedValue(response(data) as unknown as Response);
    const view = renderHook(useTransactionSubmission); await act(async () => {}); expect(view.result.current.fiatRate).toBe(0);
    act(() => view.result.current.setFiatAmount('10')); expect(view.result.current.fiatAmount).toBe('10'); expect(view.result.current.formState.amount).toBe('');
  });
  it('rejects HTTP failure before consuming its body', async () => {
    const result = response({ stellar: { eur: 2 } }, false); vi.mocked(fetch).mockResolvedValue(result as unknown as Response);
    const view = renderHook(useTransactionSubmission); await act(async () => {}); expect(view.result.current.fiatRate).toBe(0); expect(result.json).not.toHaveBeenCalled();
  });
  it('contains provider/body rejection without exposing raw errors', async () => {
    vi.mocked(fetch).mockRejectedValue(new Error('private provider response'));
    const view = renderHook(useTransactionSubmission); await act(async () => {}); expect(view.result.current.fiatRate).toBe(0);
  });
  it('preserves source input and converts valid values in both directions', async () => {
    const view = await ready(); act(() => view.result.current.setFiatAmount('10.50')); expect(view.result.current.fiatAmount).toBe('10.50'); expect(view.result.current.formState.amount).toBe('5.2500000');
    act(() => view.result.current.setAmount('4')); expect(view.result.current.formState.amount).toBe('4'); expect(view.result.current.fiatAmount).toBe('8.00');
    act(() => view.result.current.setFiatAmount('0')); expect(view.result.current.formState.amount).toBe('0.0000000');
  });
  it.each(['12oops', '-1', 'Infinity', 'NaN', '1e2', ' 2 ', '0x10', '9'.repeat(400)])('retains malformed source %s but clears converted result', async input => {
    const view = await ready(); act(() => view.result.current.setFiatAmount(input)); expect(view.result.current.fiatAmount).toBe(input); expect(view.result.current.formState.amount).toBe('');
    act(() => view.result.current.setAmount(input)); expect(view.result.current.formState.amount).toBe(input); expect(view.result.current.fiatAmount).toBe('');
  });
  it('rejects overflow and positive fiat rounded to zero XLM', async () => {
    const view = await ready(); act(() => view.result.current.setAmount('1' + '0'.repeat(308))); expect(view.result.current.fiatAmount).toBe('');
    act(() => view.result.current.setFiatAmount('0.000000001')); expect(view.result.current.formState.amount).toBe(''); expect(view.result.current.fiatAmount).toBe('0.000000001');
    const underflow = '0.' + '0'.repeat(400) + '1';
    act(() => view.result.current.setFiatAmount(underflow)); expect(view.result.current.formState.amount).toBe(''); expect(view.result.current.fiatAmount).toBe(underflow);
  });
  it('converts retained fiat input once a valid quote arrives', async () => {
    const pending = deferred<Response>(); vi.mocked(fetch).mockReturnValue(pending.promise);
    const view = renderHook(useTransactionSubmission); act(() => view.result.current.setFiatAmount('12')); expect(view.result.current.formState.amount).toBe('');
    await act(async () => pending.resolve(response({ stellar: { eur: 2 } }) as unknown as Response)); expect(view.result.current.formState.amount).toBe('6.0000000'); expect(view.result.current.fiatAmount).toBe('12');
  });
  it('recomputes when switching source direction with unchanged text', async () => {
    const view = await ready();
    act(() => view.result.current.setAmount('1.2345678'));
    expect(view.result.current.fiatAmount).toBe('2.47');
    act(() => view.result.current.setFiatAmount('2.47'));
    expect(view.result.current.formState.amount).toBe('1.2350000');
    act(() => view.result.current.setFiatAmount('2.47123'));
    const amount = view.result.current.formState.amount;
    act(() => view.result.current.setAmount(amount));
    expect(view.result.current.fiatAmount).toBe('2.47');
  });
  it('rejects finite outputs that would require exponent notation in either direction', async () => {
    const view = await ready();
    act(() => view.result.current.setAmount('1000000000000000000000'));
    expect(view.result.current.fiatAmount).toBe('');
    expect(view.result.current.formState.amount).toBe('1000000000000000000000');
    act(() => view.result.current.setFiatAmount('2000000000000000000000'));
    expect(view.result.current.formState.amount).toBe('');
    expect(view.result.current.fiatAmount).toBe('2000000000000000000000');
  });
  it('aborts StrictMode old requests and ignores their late success', async () => {
    const old = deferred<Response>(); vi.mocked(fetch).mockReturnValueOnce(old.promise).mockResolvedValueOnce(response({ stellar: { eur: 2 } }) as unknown as Response);
    const view = renderHook(useTransactionSubmission, { wrapper: StrictMode }); await waitFor(() => expect(view.result.current.fiatRate).toBe(2));
    const firstSignal = vi.mocked(fetch).mock.calls[0][1]?.signal; expect(firstSignal?.aborted).toBe(true);
    await act(async () => old.resolve(response({ stellar: { eur: 99 } }) as unknown as Response)); expect(view.result.current.fiatRate).toBe(2);
    view.unmount(); expect(vi.mocked(fetch).mock.calls[1][1]?.signal?.aborted).toBe(true);
  });
  it('ignores a pending body completion after unmount', async () => {
    const body = deferred<unknown>(); const result = { ok: true, json: vi.fn(() => body.promise) }; vi.mocked(fetch).mockResolvedValue(result as unknown as Response);
    const view = renderHook(useTransactionSubmission); await waitFor(() => expect(result.json).toHaveBeenCalledOnce()); view.unmount();
    await act(async () => body.resolve({ stellar: { eur: 99 } })); expect(view.result.current.fiatRate).toBe(0); expect(vi.mocked(fetch).mock.calls[0][1]?.signal?.aborted).toBe(true);
  });
});
