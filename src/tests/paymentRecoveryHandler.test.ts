import { beforeEach, expect, it, vi } from 'vitest';
import { createPaymentRecoveryHandler } from '../../supabase/functions/_shared/payment-recovery-handler';
const owner = '11111111-1111-4111-8111-111111111111';
const id = '22222222-2222-4222-8222-222222222222';
const body = { requestKey: 'test-request', amountMinor: 1050, currency: 'usd' };
const payment = { id: 'pi_fixture', ownerId: owner, attemptId: id, customerId: 'cus_fixture', amountMinor: 1050,
  currency: 'usd', status: 'requires_payment_method' };
const attempt = { ...body, ownerId: owner, customerId: 'cus_fixture', id, createdAtMs: 1000, providerId: null, state: 'reserved' as const };
const deps = {
  authenticate: vi.fn(), resolveCustomer: vi.fn(), recovery: {
    reserve: vi.fn(), create: vi.fn(), bind: vi.fn(), retrieve: vi.fn(), now: () => 2000,
  },
};
const handler = createPaymentRecoveryHandler(deps);
function request(value: unknown = body, headers: Record<string, string> = {}) {
  return new Request('https://fixture.invalid/payment', { method: 'POST',
    headers: { Authorization: 'Bearer test-token', 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(value) });
}
beforeEach(() => {
  vi.resetAllMocks();
  deps.authenticate.mockResolvedValue(owner);
  deps.resolveCustomer.mockResolvedValue('cus_fixture');
  deps.recovery.reserve.mockResolvedValue(attempt);
  deps.recovery.create.mockResolvedValue(payment);
  deps.recovery.bind.mockResolvedValue({ ...attempt, providerId: payment.id, state: 'created' });
});
it('takes identity and customer only from verified server dependencies', async () => {
  const result = await handler(request());
  expect(result.status).toBe(200);
  expect(result.headers.get('Cache-Control')).toBe('no-store');
  expect(deps.authenticate).toHaveBeenCalledWith('test-token');
  expect(deps.resolveCustomer).toHaveBeenCalledWith(owner);
  expect(deps.recovery.reserve).toHaveBeenCalledWith({ ...body, ownerId: owner, customerId: 'cus_fixture' });
  expect(await result.json()).toEqual({ attemptId: id, providerId: 'pi_fixture', providerStatus: 'requires_payment_method' });
});
it.each([null, [], { ...body, ownerId: owner }, { ...body, customerId: 'cus_attacker' }, { ...body, metadata: {} },
  { ...body, amountMinor: 1.5 }, { ...body, amountMinor: 0 }, { ...body, currency: 'eur' }, { ...body, requestKey: '' }])(
  'rejects malformed or caller-controlled authoritative fields %#', async value => {
    expect((await handler(request(value))).status).toBe(400);
    expect(deps.resolveCustomer).not.toHaveBeenCalled();
    expect(deps.recovery.reserve).not.toHaveBeenCalled();
  });
it.each(['', 'Basic token', 'Bearer a b'])('rejects invalid bearer before authentication: %s', async Authorization => {
  expect((await handler(request(body, { Authorization }))).status).toBe(401);
  expect(deps.authenticate).not.toHaveBeenCalled();
});
it('rejects wrong methods and media types before authentication', async () => {
  const wrongMethod = await handler(new Request('https://fixture.invalid'));
  expect(wrongMethod.status).toBe(405);
  expect(wrongMethod.headers.get('Allow')).toBe('POST');
  expect((await handler(request(body, { 'Content-Type': 'text/plain' }))).status).toBe(415);
  expect(deps.authenticate).not.toHaveBeenCalled();
});
it.each([null, 'invalid-user-id'])('rejects absent or malformed verified identity %#', async identity => {
  deps.authenticate.mockResolvedValue(identity);
  expect((await handler(request())).status).toBe(identity ? 503 : 401);
  expect(deps.resolveCustomer).not.toHaveBeenCalled();
});
it('sanitizes authentication failure', async () => {
  deps.authenticate.mockRejectedValue(new Error('secret-token'));
  const result = await handler(request());
  expect(result.status).toBe(503);
  expect(await result.text()).not.toContain('secret-token');
  expect(deps.recovery.reserve).not.toHaveBeenCalled();
});
it('requires a pre-existing trusted customer mapping', async () => {
  deps.resolveCustomer.mockResolvedValue(null);
  expect((await handler(request())).status).toBe(409);
  expect(deps.recovery.reserve).not.toHaveBeenCalled();
});
it('sanitizes uncertain provider errors and instructs request-key preservation', async () => {
  deps.recovery.create.mockRejectedValue(new Error('client_secret=private'));
  const result = await handler(request());
  expect(result.status).toBe(409);
  const text = await result.text();
  expect(text).toContain('same request key');
  expect(text).not.toContain('private');
  expect(deps.recovery.bind).not.toHaveBeenCalled();
});
it.each(['invalid-customer', 'throws'])('fails closed on customer mapping failure: %s', async mode => {
  if (mode === 'throws') deps.resolveCustomer.mockRejectedValue(new Error('private mapping detail'));
  else deps.resolveCustomer.mockResolvedValue(mode);
  const result = await handler(request());
  expect(result.status).toBe(409);
  expect(await result.text()).not.toContain('private');
  expect(deps.recovery.reserve).not.toHaveBeenCalled();
});
it('bounds body size even without a Content-Length header', async () => {
  const oversized = new Request('https://fixture.invalid', { method: 'POST', headers: {
    Authorization: 'Bearer test-token', 'Content-Type': 'application/json',
  }, body: ' '.repeat(4097) });
  expect((await handler(oversized)).status).toBe(400);
  expect(deps.recovery.reserve).not.toHaveBeenCalled();
});
it('rejects malformed JSON without resolving a customer', async () => {
  const invalid = new Request('https://fixture.invalid', { method: 'POST', headers: {
    Authorization: 'Bearer test-token', 'Content-Type': 'application/json',
  }, body: '{' });
  expect((await handler(invalid)).status).toBe(400);
  expect(deps.resolveCustomer).not.toHaveBeenCalled();
});
