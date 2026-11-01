import { recoverPaymentAttempt, type RecoveryDependencies } from './payment-recovery.ts';

export interface RecoveryHandlerDependencies {
  // Verify bearer with the auth service; never decode an unverified JWT as identity.
  authenticate(token: string): Promise<string | null>;
  // Read a server-owned mapping. Do not accept a browser customer ID or search by email.
  resolveCustomer(ownerId: string): Promise<string | null>;
  recovery: RecoveryDependencies;
}
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const maxBytes = 4096;
function response(status: number, body: object) {
  return new Response(JSON.stringify(body), { status, headers: {
    'Content-Type': 'application/json', 'Cache-Control': 'no-store',
  } });
}
class BodyReadInterrupted extends Error {}
export interface RecoveryHandlerOptions { bodyReadTimeoutMs?: number }

/** Deadline applies only while consuming the body, not to authentication or provider work. */
async function readBody(request: Request, timeoutMs: number): Promise<unknown> {
  const length = request.headers.get('Content-Length');
  if (length !== null && (!/^\d+$/.test(length) || Number(length) > maxBytes)) throw new Error('Invalid length');
  if (!request.body) throw new Error('Missing body');
  const reader = request.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let size = 0, text = '', complete = false;
  let interrupt!: (reason: BodyReadInterrupted) => void;
  const interrupted = new Promise<never>((_, reject) => { interrupt = reject; });
  const onAbort = () => interrupt(new BodyReadInterrupted());
  const timer = setTimeout(onAbort, timeoutMs);
  request.signal.addEventListener('abort', onAbort, { once: true });
  try {
    if (request.signal.aborted) throw new BodyReadInterrupted();
    for (;;) {
      const { done, value } = await Promise.race([reader.read(), interrupted]);
      if (request.signal.aborted) throw new BodyReadInterrupted();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) throw new Error('Oversized body');
      text += decoder.decode(value, { stream: true });
    }
    const value = JSON.parse(text + decoder.decode());
    complete = true;
    return value;
  } finally {
    clearTimeout(timer);
    request.signal.removeEventListener('abort', onAbort);
    // A stream's underlying cancel promise may never settle. Do not await it.
    if (!complete) {
      try { void reader.cancel().catch(() => undefined); } catch { /* Already closed. */ }
    }
    reader.releaseLock();
  }
}
/** Candidate HTTP boundary; no Deno.serve, SDK construction or deployment registration. */
export function createPaymentRecoveryHandler(deps: RecoveryHandlerDependencies, options: RecoveryHandlerOptions = {}) {
  const bodyReadTimeoutMs = options.bodyReadTimeoutMs ?? 10000;
  if (!Number.isInteger(bodyReadTimeoutMs) || bodyReadTimeoutMs < 1 || bodyReadTimeoutMs > 30000) {
    throw new Error('Invalid body read timeout');
  }
  return async (request: Request): Promise<Response> => {
    if (request.method !== 'POST') {
      const result = response(405, { error: 'Method not allowed' });
      result.headers.set('Allow', 'POST');
      return result;
    }
    const header = request.headers.get('Authorization') || '';
    const bearer = /^Bearer ([^\s]+)$/.exec(header);
    if (!bearer || header.length > 16384) return response(401, { error: 'Unauthorized' });
    if (request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
      return response(415, { error: 'JSON required' });
    }
    if (request.signal.aborted) return response(408, { error: 'Request body unavailable' });
    let owner: string | null;
    try { owner = await deps.authenticate(bearer[1]); }
    catch { return response(503, { error: 'Authentication unavailable' }); }
    if (!owner) return response(401, { error: 'Unauthorized' });
    if (!uuid.test(owner)) return response(503, { error: 'Authentication unavailable' });

    let body: Record<string, unknown>;
    try {
      const value = await readBody(request, bodyReadTimeoutMs);
      if (request.signal.aborted) throw new BodyReadInterrupted();
      if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid object');
      body = value as Record<string, unknown>;
      if (Object.keys(body).some(key => !['requestKey', 'amountMinor', 'currency'].includes(key))
        || typeof body.requestKey !== 'string' || !body.requestKey.trim() || body.requestKey.length > 128
        || typeof body.amountMinor !== 'number' || !Number.isSafeInteger(body.amountMinor)
        || body.amountMinor <= 0 || body.amountMinor > 100000000 || body.currency !== 'usd') throw new Error('Invalid request');
    } catch (error) {
      if (error instanceof BodyReadInterrupted) return response(408, { error: 'Request body unavailable' });
      return response(400, { error: 'Invalid payment request' });
    }

    try {
      const customer = await deps.resolveCustomer(owner);
      if (!customer || !/^cus_[a-zA-Z0-9]+$/.test(customer)) {
        return response(409, { error: 'Payment account requires setup' });
      }
      const result = await recoverPaymentAttempt({ ownerId: owner, customerId: customer,
        requestKey: body.requestKey as string, amountMinor: body.amountMinor as number, currency: 'usd' }, deps.recovery);
      return response(200, result);
    } catch {
      // The caller must retain its request key, not start a new payment after uncertainty.
      return response(409, { error: 'Payment requires recovery. Keep the same request key.' });
    }
  };
}
