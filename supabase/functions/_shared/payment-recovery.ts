// Candidate coordinator only: not wired to live handlers or a provider SDK.
export interface AttemptRequest {
  ownerId: string;
  requestKey: string;
  customerId: string;
  amountMinor: number;
  currency: 'usd';
}
export interface PaymentAttempt extends AttemptRequest {
  id: string;
  createdAtMs: number;
  providerId: string | null;
  state: 'reserved' | 'created' | 'confirmed' | 'canceled';
}
export interface ProviderPayment {
  id: string;
  customerId: string;
  amountMinor: number;
  currency: string;
  attemptId: string;
  ownerId: string;
  status: string;
}
export interface RecoveryDependencies {
  // Must commit reservation, then read trusted persisted fields before resolving.
  reserve(request: AttemptRequest): Promise<PaymentAttempt>;
  bind(attempt: PaymentAttempt, payment: ProviderPayment): Promise<PaymentAttempt>;
  create(input: { amountMinor: number; currency: 'usd'; customerId: string;
    metadata: { attemptId: string; ownerId: string } }, idempotencyKey: string): Promise<ProviderPayment>;
  retrieve(providerId: string): Promise<ProviderPayment>;
  now(): number;
}
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const maxUnboundAgeMs = 23 * 60 * 60 * 1000;
function validateRequest(request: AttemptRequest) {
  if (!uuid.test(request.ownerId) || typeof request.requestKey !== 'string'
    || !request.requestKey.trim() || request.requestKey.length > 128
    || typeof request.customerId !== 'string' || !request.customerId.trim()
    || !Number.isSafeInteger(request.amountMinor) || request.amountMinor <= 0
    || request.amountMinor > 100000000 || request.currency !== 'usd') {
    throw new Error('Invalid attempt request');
  }
}
function validateAttempt(a: PaymentAttempt, request: AttemptRequest) {
  if (!a || !uuid.test(a.id) || a.ownerId !== request.ownerId || a.requestKey !== request.requestKey
    || a.customerId !== request.customerId || a.amountMinor !== request.amountMinor || a.currency !== request.currency
    || !Number.isFinite(a.createdAtMs) || a.createdAtMs < 0
    || !['reserved', 'created', 'confirmed'].includes(a.state)
    || (a.state === 'reserved' ? a.providerId !== null : typeof a.providerId !== 'string' || !a.providerId.trim())) {
    throw new Error('Stored attempt requires reconciliation');
  }
}
function validatePayment(payment: ProviderPayment, a: PaymentAttempt) {
  if (!payment || typeof payment.id !== 'string' || !payment.id.trim()
    || (a.providerId !== null && payment.id !== a.providerId)
    || payment.ownerId !== a.ownerId || payment.attemptId !== a.id
    || payment.customerId !== a.customerId || payment.amountMinor !== a.amountMinor || payment.currency !== a.currency
    || !['requires_payment_method', 'requires_confirmation', 'requires_action', 'processing', 'requires_capture', 'succeeded'].includes(payment.status)
    || (a.state === 'confirmed' && payment.status !== 'succeeded')) {
    throw new Error('Provider evidence requires reconciliation');
  }
}
export async function recoverPaymentAttempt(request: AttemptRequest, deps: RecoveryDependencies) {
  validateRequest(request);
  // Copy caller values before awaits; provider inputs are later built from persisted data.
  const expected = { ...request };
  const a = { ...await deps.reserve({ ...expected }) };
  validateAttempt(a, expected);
  const now = deps.now();
  if (!Number.isFinite(now) || a.createdAtMs > now) throw new Error('Invalid recovery clock');
  let payment: ProviderPayment;
  if (a.providerId !== null) {
    // A failed retrieval never falls back to creation.
    payment = await deps.retrieve(a.providerId);
  } else {
    if (now - a.createdAtMs >= maxUnboundAgeMs) throw new Error('Unbound attempt requires reconciliation');
    payment = await deps.create({ amountMinor: a.amountMinor, currency: a.currency, customerId: a.customerId,
      metadata: { attemptId: a.id, ownerId: a.ownerId } }, `alprax-attempt-v1:${a.id}`);
  }
  validatePayment(payment, a);
  if (a.providerId === null) {
    const bound = await deps.bind({ ...a }, { ...payment });
    validateAttempt(bound, expected);
    if (bound.id !== a.id || bound.createdAtMs !== a.createdAtMs || bound.providerId !== payment.id
      || bound.state === 'reserved') throw new Error('Binding requires reconciliation');
  }
  // Provider status is not a statement that funds were credited or settled.
  return { attemptId: a.id, providerId: payment.id, providerStatus: payment.status };
}
