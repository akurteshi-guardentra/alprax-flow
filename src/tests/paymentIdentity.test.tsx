import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ getUser: vi.fn(), invoke: vi.fn(), success: vi.fn(), error: vi.fn(), refresh: vi.fn() }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: {
  auth: { getUser: mocks.getUser }, functions: { invoke: mocks.invoke },
} }));
vi.mock('sonner', () => ({ toast: { success: mocks.success, error: mocks.error } }));
vi.mock('@/hooks/useStellarAccount', () => ({ useStellarAccount: () => ({ refreshBalance: mocks.refresh }) }));
vi.mock('@/lib/haptics', () => ({ hapticFeedback: vi.fn() }));
import { PaymentService } from '@/services/PaymentService';
import { usePaymentFlow } from '@/hooks/usePaymentFlow';

const orderId = '11111111-1111-4111-8111-111111111111';
const paymentIntentId = 'pi_test1234567890';
const created = { orderId, paymentIntentId, clientSecret: 'synthetic-secret' };
beforeEach(() => {
  vi.clearAllMocks();
  mocks.getUser.mockResolvedValue({ data: { user: { id: 'synthetic-user' } } });
  mocks.invoke.mockImplementation(name => Promise.resolve({
    data: name === 'create-payment-intent' ? created : { success: false }, error: null,
  }));
});

describe('payment identifier boundary', () => {
  it.each([[orderId, orderId], [paymentIntentId, paymentIntentId], [paymentIntentId, ''], ['', orderId]])(
    'rejects malformed or conflated identifiers before authentication (%s, %s)', async (intent, order) => {
      expect(await PaymentService.confirmPayment(intent, order)).toBe(false);
      expect(mocks.getUser).not.toHaveBeenCalled();
      expect(mocks.invoke).not.toHaveBeenCalled();
    },
  );
  it('keeps provider and order identifiers separate on confirmation', async () => {
    await PaymentService.confirmPayment(paymentIntentId, orderId);
    expect(mocks.invoke).toHaveBeenCalledWith('confirm-payment', { body: { paymentIntentId, orderId } });
  });
  it.each([null, {}, { ...created, orderId: paymentIntentId }, { ...created, paymentIntentId: orderId }, { ...created, clientSecret: '' }])(
    'rejects malformed creation responses (%#)', async response => {
      mocks.invoke.mockResolvedValue({ data: response, error: null });
      expect(await PaymentService.createPaymentIntent(1000)).toBeNull();
    },
  );
  it.each(['true', 'false'])('does not interpret truthy nonboolean success %s as confirmation', async success => {
    mocks.invoke.mockResolvedValue({ data: { success }, error: null });
    expect(await PaymentService.confirmPayment(paymentIntentId, orderId)).toBe(false);
    expect(mocks.success).not.toHaveBeenCalled();
  });
  it('does not claim that confirmed provider payment is credited', async () => {
    mocks.invoke.mockResolvedValue({ data: { success: true }, error: null });
    expect(await PaymentService.confirmPayment(paymentIntentId, orderId)).toBe(true);
    expect(mocks.success).toHaveBeenCalledWith('Payment confirmed. Funding settlement is pending verification.');
  });
});

describe('payment flow keeps the current provider/order pair', () => {
  it('passes the actual provider ID and order UUID from creation', async () => {
    const { result } = renderHook(() => usePaymentFlow());
    await act(async () => { await result.current.createPaymentIntent(1000); });
    mocks.invoke.mockClear();
    await act(async () => { await result.current.confirmPayment(); });
    expect(mocks.invoke).toHaveBeenCalledWith('confirm-payment', { body: { paymentIntentId, orderId } });
  });
  it('rejects an explicit provider ID belonging to a different current payment', async () => {
    const { result } = renderHook(() => usePaymentFlow());
    await act(async () => { await result.current.createPaymentIntent(1000); });
    mocks.invoke.mockClear();
    await act(async () => { expect(await result.current.confirmPayment('pi_different123456')).toBe(false); });
    expect(mocks.invoke).not.toHaveBeenCalled();
  });
  it('requires a current order even when given a provider ID', async () => {
    const { result } = renderHook(() => usePaymentFlow());
    await act(async () => { expect(await result.current.confirmPayment(paymentIntentId)).toBe(false); });
    expect(mocks.invoke).not.toHaveBeenCalled();
  });
});
