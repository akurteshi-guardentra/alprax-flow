import type { AttemptRequest, PaymentAttempt, ProviderPayment, RecoveryDependencies } from './payment-recovery.ts';

/** The caller must bind this RPC transport to the candidate payment_contract schema. */
export type AttemptRpc = (name: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }>;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const failure = () => new Error('Payment attempt persistence requires reconciliation');
const isUuid = (value: unknown): value is string => typeof value === 'string' && uuid.test(value);
const nonempty = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;

function amount(value: unknown): number {
  const parsed = typeof value === 'string' && /^[1-9]\d*$/.test(value) ? Number(value) : value;
  if (typeof parsed !== 'number' || !Number.isSafeInteger(parsed) || parsed <= 0 || parsed > 100000000) throw failure();
  return parsed;
}
function timestamp(value: unknown): number {
  if (typeof value !== 'string') throw failure();
  const match = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2}):(\d{2})(?:\.\d{1,6})?(Z|[+-]\d{2}:?\d{2})$/.exec(value);
  if (!match) throw failure();
  const [, year, month, day, hour, minute, second] = match;
  if (+month < 1 || +month > 12 || +day < 1 || +day > new Date(Date.UTC(+year, +month, 0)).getUTCDate()
    || +hour > 23 || +minute > 59 || +second > 59) throw failure();
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed) || parsed < 0) throw failure();
  return parsed;
}
function validateRequest(request: AttemptRequest) {
  if (!isUuid(request.ownerId) || !nonempty(request.requestKey) || request.requestKey.length > 128
    || !nonempty(request.customerId) || request.currency !== 'usd' || amount(request.amountMinor) !== request.amountMinor) throw failure();
}
function parseRow(data: unknown): PaymentAttempt {
  if (!Array.isArray(data) || data.length !== 1 || typeof data[0] !== 'object' || data[0] === null) throw failure();
  const row = data[0] as Record<string, unknown>;
  if (!isUuid(row.id) || !isUuid(row.owner_id) || !nonempty(row.idempotency_key) || row.idempotency_key.length > 128
    || !nonempty(row.customer_id) || row.currency !== 'usd') throw failure();
  const state = row.state;
  if (state !== 'reserved' && state !== 'created' && state !== 'confirmed' && state !== 'canceled') throw failure();
  if (row.provider_id !== null && !nonempty(row.provider_id)) throw failure();
  if (state === 'reserved' ? row.provider_id !== null : state !== 'canceled' && row.provider_id === null) throw failure();
  return { id: row.id, ownerId: row.owner_id, requestKey: row.idempotency_key, customerId: row.customer_id,
    amountMinor: amount(row.amount_minor), currency: 'usd', createdAtMs: timestamp(row.created_at),
    providerId: row.provider_id as string | null, state };
}

export function createAttemptRepository(rpc: AttemptRpc): Pick<RecoveryDependencies, 'reserve' | 'bind'> {
  async function invoke(name: string, args: Record<string, unknown>): Promise<unknown> {
    try {
      const result = await rpc(name, args);
      if (!result || result.error !== null) throw failure();
      return result.data;
    } catch { throw failure(); } // Do not propagate backend messages, SQL details or secrets.
  }
  async function read(id: string, expected: AttemptRequest): Promise<PaymentAttempt> {
    const result = parseRow(await invoke('read_attempt', { p_attempt: id, p_owner: expected.ownerId }));
    if (result.id !== id || result.ownerId !== expected.ownerId || result.requestKey !== expected.requestKey
      || result.customerId !== expected.customerId || result.amountMinor !== expected.amountMinor || result.currency !== expected.currency) throw failure();
    return result;
  }
  return {
    async reserve(request) {
      validateRequest(request);
      const expected = { ...request };
      const id = await invoke('reserve_attempt', { p_owner: expected.ownerId, p_key: expected.requestKey,
        p_customer: expected.customerId, p_amount: expected.amountMinor, p_currency: expected.currency });
      if (!isUuid(id)) throw failure();
      return read(id, expected);
    },
    async bind(attempt, payment: ProviderPayment) {
      validateRequest(attempt);
      if (!isUuid(attempt.id) || !Number.isFinite(attempt.createdAtMs) || attempt.createdAtMs < 0
        || !['reserved', 'created', 'confirmed'].includes(attempt.state)
        || (attempt.state === 'reserved' ? attempt.providerId !== null : !nonempty(attempt.providerId))
        || !nonempty(payment.id) || payment.attemptId !== attempt.id || payment.ownerId !== attempt.ownerId
        || payment.customerId !== attempt.customerId || payment.amountMinor !== attempt.amountMinor || payment.currency !== attempt.currency
        || (attempt.providerId !== null && attempt.providerId !== payment.id)) throw failure();
      const expected = { ...attempt };
      const providerId = payment.id;
      const id = await invoke('bind_provider_attempt', { p_attempt: expected.id, p_owner: expected.ownerId,
        p_provider: providerId, p_customer: expected.customerId, p_amount: expected.amountMinor, p_currency: expected.currency });
      if (id !== expected.id) throw failure();
      const bound = await read(expected.id, expected);
      if (bound.providerId !== providerId || bound.createdAtMs !== expected.createdAtMs
        || (bound.state !== 'created' && bound.state !== 'confirmed')) throw failure();
      return bound;
    },
  };
}
