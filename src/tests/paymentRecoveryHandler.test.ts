// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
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
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });
function streamed(signal?: AbortSignal, cancel = vi.fn()) {
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const stream = new ReadableStream<Uint8Array>({ start(value) { controller = value; }, cancel });
  const init: RequestInit & { duplex: 'half' } = { method: 'POST', duplex: 'half', signal, body: stream,
    headers: { Authorization: 'Bearer test-token', 'Content-Type': 'application/json' } };
  return { request: new Request('https://fixture.invalid/payment', init), stream, controller, cancel };
}
function expectNoPaymentWork() {
  expect(deps.resolveCustomer).not.toHaveBeenCalled(); expect(deps.recovery.reserve).not.toHaveBeenCalled();
  expect(deps.recovery.create).not.toHaveBeenCalled(); expect(deps.recovery.retrieve).not.toHaveBeenCalled(); expect(deps.recovery.bind).not.toHaveBeenCalled();
}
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
it.each([0, -1, 0.5, Infinity, NaN, 30001])('rejects invalid body timeout at construction: %s', timeout => {
  expect(() => createPaymentRecoveryHandler(deps, { bodyReadTimeoutMs: timeout })).toThrow('Invalid body read timeout');
  expect(deps.authenticate).not.toHaveBeenCalled();
});
it('times out a stalled body and releases reader/listener without waiting for cancel', async () => {
  vi.useFakeTimers();
  const cancel = vi.fn(() => new Promise<void>(() => undefined));
  const source = streamed(undefined, cancel); const remove = vi.spyOn(source.request.signal, 'removeEventListener');
  const result = createPaymentRecoveryHandler(deps, { bodyReadTimeoutMs: 50 })(source.request);
  await vi.advanceTimersByTimeAsync(50);
  const response = await result; expect(response.status).toBe(408); expect(await response.json()).toEqual({ error: 'Request body unavailable' });
  expect(cancel).toHaveBeenCalledTimes(1); expect(source.stream.locked).toBe(false); expect(remove).toHaveBeenCalledWith('abort', expect.any(Function));
  expect(vi.getTimerCount()).toBe(0); expectNoPaymentWork();
});
it('handles a rejected underlying cancel without leaking rejection or details', async () => {
  vi.useFakeTimers(); const source = streamed(undefined, vi.fn(async () => { throw new Error('private cancel failure'); }));
  const result = createPaymentRecoveryHandler(deps, { bodyReadTimeoutMs: 1 })(source.request);
  await vi.advanceTimersByTimeAsync(1);
  const response = await result; expect(response.status).toBe(408); expect(await response.text()).not.toContain('private');
  await Promise.resolve(); expect(source.cancel).toHaveBeenCalledTimes(1); expect(source.stream.locked).toBe(false);
  expect(vi.getTimerCount()).toBe(0); expectNoPaymentWork();
});
it('uses the bounded default deadline without extending it for incoming chunks', async () => {
  vi.useFakeTimers(); const source = streamed(); const result = handler(source.request);
  await vi.advanceTimersByTimeAsync(9999); source.controller.enqueue(new TextEncoder().encode('{'));
  await vi.advanceTimersByTimeAsync(1); expect((await result).status).toBe(408); expectNoPaymentWork(); expect(vi.getTimerCount()).toBe(0);
});
it('rejects an already aborted request before authentication', async () => {
  const abort = new AbortController(); abort.abort(); const source = streamed(abort.signal);
  expect((await handler(source.request)).status).toBe(408); expect(deps.authenticate).not.toHaveBeenCalled(); expectNoPaymentWork();
});
it('rejects abort while authentication was pending before body work', async () => {
  vi.useFakeTimers(); let verified!: (value: string) => void;
  deps.authenticate.mockReturnValue(new Promise(resolve => { verified = resolve; }));
  const abort = new AbortController(); const source = streamed(abort.signal); const result = handler(source.request);
  abort.abort('private reason'); verified(owner);
  expect((await result).status).toBe(408); expect(source.cancel).toHaveBeenCalledTimes(1); expect(source.stream.locked).toBe(false); expect(vi.getTimerCount()).toBe(0); expectNoPaymentWork();
});
it('aborts a pending body read and sanitizes the cancellation reason', async () => {
  vi.useFakeTimers(); const abort = new AbortController(); const source = streamed(abort.signal);
  const result = handler(source.request); await vi.advanceTimersByTimeAsync(0); abort.abort('private reason');
  const response = await result; expect(response.status).toBe(408); expect(await response.text()).not.toContain('private');
  expect(source.cancel).toHaveBeenCalledTimes(1); expect(source.stream.locked).toBe(false); expect(vi.getTimerCount()).toBe(0); expectNoPaymentWork();
});
it('cleans up body resources on success and ignores subsequent body deadline', async () => {
  vi.useFakeTimers(); const source = streamed(); const remove = vi.spyOn(source.request.signal, 'removeEventListener');
  const result = handler(source.request); source.controller.enqueue(new TextEncoder().encode(JSON.stringify(body))); source.controller.close();
  expect((await result).status).toBe(200); expect(source.cancel).not.toHaveBeenCalled(); expect(source.stream.locked).toBe(false);
  expect(remove).toHaveBeenCalledWith('abort', expect.any(Function)); expect(vi.getTimerCount()).toBe(0);
  await vi.advanceTimersByTimeAsync(30000); expect(deps.recovery.create).toHaveBeenCalledTimes(1);
});
it('oversized body cancels without waiting for a hanging underlying cancel', async () => {
  vi.useFakeTimers(); const source = streamed(undefined, vi.fn(() => new Promise<void>(() => undefined)));
  const result = handler(source.request); source.controller.enqueue(new Uint8Array(4097));
  expect((await result).status).toBe(400); expect(source.stream.locked).toBe(false); expect(vi.getTimerCount()).toBe(0); expectNoPaymentWork();
});
it('cleans up a throwing stream without exposing its failure', async () => {
  vi.useFakeTimers(); const source = streamed(); const result = handler(source.request); source.controller.error(new Error('private stream failure'));
  const response = await result; expect(response.status).toBe(400); expect(await response.text()).not.toContain('private');
  expect(source.stream.locked).toBe(false); expect(vi.getTimerCount()).toBe(0); expectNoPaymentWork();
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
