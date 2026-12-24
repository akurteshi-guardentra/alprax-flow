import { describe, expect, it, vi } from 'vitest';
import { recoverPaymentAttempt, type PaymentAttempt, type ProviderPayment, type AttemptRequest } from '../../supabase/functions/_shared/payment-recovery';

const request: AttemptRequest = { ownerId: '11111111-1111-4111-8111-111111111111', requestKey: 'checkout-1',
  customerId: 'cus_fixture', amountMinor: 1050, currency: 'usd' };
const id = '22222222-2222-4222-8222-222222222222';
const now = 100000000;
function setup(overrides: Partial<PaymentAttempt> = {}) {
  let attempt: PaymentAttempt = { ...request, id, createdAtMs: now - 1000, providerId: null, state: 'reserved', ...overrides };
  const payment: ProviderPayment = { id: 'pi_fixture', customerId: request.customerId, amountMinor: 1050,
    currency: 'usd', attemptId: id, ownerId: request.ownerId, status: 'requires_payment_method' };
  const deps = {
    reserve: vi.fn(async () => ({ ...attempt })),
    create: vi.fn(async () => ({ ...payment })), retrieve: vi.fn(async () => ({ ...payment })),
    bind: vi.fn(async () => { attempt = { ...attempt, providerId: payment.id, state: 'created' }; return { ...attempt }; }),
    now: () => now,
  };
  return { deps, payment };
}
describe('provider recovery candidate', () => {
  it('uses persisted attempt ID for creation, then retrieves on subsequent recovery', async () => {
    const { deps } = setup();
    const result = await recoverPaymentAttempt(request, deps);
    expect(result).toEqual({ attemptId: id, providerId: 'pi_fixture', providerStatus: 'requires_payment_method' });
    expect(deps.create).toHaveBeenCalledWith({ amountMinor: 1050, currency: 'usd', customerId: 'cus_fixture',
      metadata: { attemptId: id, ownerId: request.ownerId } }, `alprax-attempt-v1:${id}`);
    await recoverPaymentAttempt(request, deps);
    expect(deps.create).toHaveBeenCalledTimes(1);
    expect(deps.retrieve).toHaveBeenCalledWith('pi_fixture');
  });
  it('reuses identical parameters/token after a lost provider response', async () => {
    const { deps } = setup();
    deps.create.mockRejectedValueOnce(new Error('response lost'));
    await expect(recoverPaymentAttempt(request, deps)).rejects.toThrow('response lost');
    expect(deps.bind).not.toHaveBeenCalled();
    await recoverPaymentAttempt(request, deps);
    expect(deps.create.mock.calls[0]).toEqual(deps.create.mock.calls[1]);
  });
  it('reuses the provider token after persistence fails', async () => {
    const { deps } = setup();
    deps.bind.mockRejectedValueOnce(new Error('database unavailable'));
    await expect(recoverPaymentAttempt(request, deps)).rejects.toThrow('database unavailable');
    await recoverPaymentAttempt(request, deps);
    expect(deps.create.mock.calls[0]).toEqual(deps.create.mock.calls[1]);
  });
  it('never creates when retrieval of an already-bound provider ID fails', async () => {
    const { deps } = setup({ providerId: 'pi_fixture', state: 'created' });
    deps.retrieve.mockRejectedValue(new Error('not found'));
    await expect(recoverPaymentAttempt(request, deps)).rejects.toThrow('not found');
    expect(deps.create).not.toHaveBeenCalled();
  });
  it.each([23 * 3600000, 24 * 3600000])('refuses old unresolved attempts at age %i', async age => {
    const { deps } = setup({ createdAtMs: now - age });
    await expect(recoverPaymentAttempt(request, deps)).rejects.toThrow('reconciliation');
    expect(deps.create).not.toHaveBeenCalled();
  });
  it('retrieves an old bound attempt without recreating it', async () => {
    const { deps } = setup({ providerId: 'pi_fixture', state: 'created', createdAtMs: 0 });
    await recoverPaymentAttempt(request, deps);
    expect(deps.retrieve).toHaveBeenCalledOnce();
    expect(deps.create).not.toHaveBeenCalled();
  });
  it.each([{ ownerId: 'wrong' }, { amountMinor: 1 }, { customerId: 'wrong' }, { createdAtMs: NaN },
    { createdAtMs: now + 1 }, { state: 'canceled' as const }])('rejects inconsistent stored attempt %#', async override => {
    const { deps } = setup(override);
    await expect(recoverPaymentAttempt(request, deps)).rejects.toThrow();
    expect(deps.create).not.toHaveBeenCalled();
    expect(deps.retrieve).not.toHaveBeenCalled();
  });
  it.each([{ amountMinor: 1 }, { customerId: 'wrong' }, { ownerId: 'wrong' }, { attemptId: 'wrong' },
    { currency: 'eur' }, { status: 'canceled' }])('rejects mismatched provider response before binding %#', async override => {
    const { deps, payment } = setup();
    deps.create.mockResolvedValue({ ...payment, ...override });
    await expect(recoverPaymentAttempt(request, deps)).rejects.toThrow('Provider evidence');
    expect(deps.bind).not.toHaveBeenCalled();
  });
  it('rejects invalid request before reserving or contacting a provider', async () => {
    const { deps } = setup();
    await expect(recoverPaymentAttempt({ ...request, amountMinor: 1.5 }, deps)).rejects.toThrow('Invalid attempt');
    expect(deps.reserve).not.toHaveBeenCalled();
    expect(deps.create).not.toHaveBeenCalled();
  });
  it('does not report recovered creation when binding returns another provider ID', async () => {
    const { deps } = setup();
    deps.bind.mockResolvedValue({ ...request, id, createdAtMs: now - 1000, providerId: 'pi_wrong', state: 'created' });
    await expect(recoverPaymentAttempt(request, deps)).rejects.toThrow('Binding requires');
  });
  it('rejects retrieval that returns another provider payment', async () => {
    const { deps, payment } = setup({ providerId: 'pi_fixture', state: 'created' });
    deps.retrieve.mockResolvedValue({ ...payment, id: 'pi_wrong' });
    await expect(recoverPaymentAttempt(request, deps)).rejects.toThrow('Provider evidence');
    expect(deps.create).not.toHaveBeenCalled();
  });
  it('holds a confirmed attempt if provider status regresses', async () => {
    const { deps } = setup({ providerId: 'pi_fixture', state: 'confirmed' });
    await expect(recoverPaymentAttempt(request, deps)).rejects.toThrow('Provider evidence');
    expect(deps.create).not.toHaveBeenCalled();
  });
  it('overlapping recoveries use identical creation parameters and token', async () => {
    const { deps } = setup();
    const [first, second] = await Promise.all([recoverPaymentAttempt(request, deps), recoverPaymentAttempt(request, deps)]);
    expect(first).toEqual(second);
    expect(deps.create).toHaveBeenCalledTimes(2);
    expect(deps.create.mock.calls[0]).toEqual(deps.create.mock.calls[1]);
  });
});
