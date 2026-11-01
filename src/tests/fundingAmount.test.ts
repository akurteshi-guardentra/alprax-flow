import { beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ invoke: vi.fn(), getUser: vi.fn() }));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: { auth: { getUser: mocks.getUser }, functions: { invoke: mocks.invoke } },
}));
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
import { FundingIntegrationService } from '../services/FundingIntegrationService';

describe('USD funding amount at the edge request boundary', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getUser.mockResolvedValue({ data: { user: { id: 'test-user' } } });
    mocks.invoke.mockResolvedValue({ data: {
      clientSecret: 'test-only', paymentIntentId: 'pi_test1234567890', orderId: '11111111-1111-4111-8111-111111111111',
    }, error: null });
  });
  it.each([[1, 0.01], [1050, 10.5], [10000, 100]])(
    'sends %i cents as %s dollars through the real service adapter', async (cents, dollars) => {
      await FundingIntegrationService.createFundingPaymentIntent(cents);
      expect(mocks.invoke).toHaveBeenCalledExactlyOnceWith('create-payment-intent', {
        body: { amount: dollars, currency: 'usd', description: 'Add funds to account',
          metadata: { type: 'account_funding' } },
      });
    },
  );
  it.each([0, -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1])(
    'rejects invalid cents before authentication or provider requests (%s)', async amount => {
      await expect(FundingIntegrationService.createFundingPaymentIntent(amount)).rejects.toThrow('positive integer');
      expect(mocks.getUser).not.toHaveBeenCalled();
      expect(mocks.invoke).not.toHaveBeenCalled();
    },
  );
});
