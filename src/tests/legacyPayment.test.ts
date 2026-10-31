import { expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ getUser: vi.fn(), invoke: vi.fn() }));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: { auth: { getUser: mocks.getUser }, functions: { invoke: mocks.invoke } },
}));
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
import { PaymentService } from '../services/PaymentService';

it('never reports a successful payment from the unsupported legacy entrypoint', async () => {
  const result = await PaymentService.processPayment('test-only-secret', { type: 'card' });
  expect(result.success).toBe(false);
  expect(result.error).toContain('no longer supported');
  expect(mocks.getUser).not.toHaveBeenCalled();
  expect(mocks.invoke).not.toHaveBeenCalled();
});
