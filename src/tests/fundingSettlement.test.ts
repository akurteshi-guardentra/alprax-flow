import { beforeEach, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ confirm: vi.fn(), from: vi.fn(), getUser: vi.fn(), success: vi.fn() }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: {
  auth: { getUser: mocks.getUser }, from: mocks.from,
} }));
vi.mock('../services/StripePaymentService', () => ({ StripePaymentService: { confirmPayment: mocks.confirm } }));
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: mocks.success } }));
import { FundingIntegrationService } from '../services/FundingIntegrationService';

beforeEach(() => vi.clearAllMocks());
it('keeps confirmed payment pending without creating a synthetic Stellar credit', async () => {
  mocks.confirm.mockResolvedValue({ success: true, amount: 10, currency: 'usd' });
  const result = await FundingIntegrationService.processSuccessfulFunding('pi_test', 'order-test', 999999);
  expect(result).toEqual({ success: false, paymentConfirmed: true, status: 'pending_settlement' });
  expect(mocks.confirm).toHaveBeenCalledWith('pi_test', 'order-test');
  expect(mocks.from).not.toHaveBeenCalled();
  expect(mocks.getUser).not.toHaveBeenCalled();
  expect(mocks.success).not.toHaveBeenCalled();
});
it('does not credit a failed provider confirmation', async () => {
  mocks.confirm.mockResolvedValue({ success: false, error: 'Not confirmed' });
  await expect(FundingIntegrationService.processSuccessfulFunding('pi_test', 'order-test', 1000)).rejects.toThrow('Not confirmed');
  expect(mocks.from).not.toHaveBeenCalled();
  expect(mocks.success).not.toHaveBeenCalled();
});
it('does not treat a truthy malformed success value as confirmed', async () => {
  mocks.confirm.mockResolvedValue({ success: 'false' });
  await expect(FundingIntegrationService.processSuccessfulFunding('pi_test', 'order-test', 1000)).rejects.toThrow('Payment confirmation failed');
  expect(mocks.from).not.toHaveBeenCalled();
  expect(mocks.success).not.toHaveBeenCalled();
});
