import type { ProviderContext } from './customer-provisioning.ts';
import type { ProviderPayment, RecoveryDependencies } from './payment-recovery.ts';
import type { ConfirmationEvidence } from './payment-confirmation-repository.ts';

export interface StripeRecoveryClient {
  // Must inspect the authenticated account using the SAME fixed account scope as paymentIntents.
  // Looking up an arbitrary expected account ID is not an authentication check.
  currentAccount(): Promise<unknown>;
  paymentIntents: {
    create(params: { amount: number; currency: 'usd'; customer: string; confirm: false;
      metadata: { alprax_attempt_id: string; alprax_owner_id: string } },
      options: { idempotencyKey: string }): Promise<unknown>;
    retrieve(id: string): Promise<unknown>;
  };
}
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const paymentId = /^pi_[a-zA-Z0-9]+$/;
const customerId = /^cus_[a-zA-Z0-9]+$/;
const statuses = new Set(['requires_payment_method', 'requires_confirmation', 'requires_action',
  'processing', 'requires_capture', 'succeeded', 'canceled']);
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Malformed provider response');
  return value as Record<string, unknown>;
}
function matches(value: unknown, pattern: RegExp): value is string {
  return typeof value === 'string' && pattern.test(value);
}
function parse(value: unknown, livemode: boolean): ProviderPayment {
  const row = record(value);
  const metadata = record(row.metadata);
  const customer = typeof row.customer === 'string' ? row.customer : (() => {
    const expanded = record(row.customer);
    if (expanded.deleted !== undefined && expanded.deleted !== false) throw new Error('Unavailable customer');
    return expanded.id;
  })();
  if (row.object !== 'payment_intent' || row.livemode !== livemode || !matches(row.id, paymentId) || !matches(customer, customerId)
    || typeof row.amount !== 'number' || !Number.isSafeInteger(row.amount) || row.amount <= 0 || row.amount > 100000000
    || row.currency !== 'usd' || typeof row.status !== 'string' || !statuses.has(row.status)
    || !matches(metadata.alprax_attempt_id, uuid) || !matches(metadata.alprax_owner_id, uuid)) {
    throw new Error('Malformed provider response');
  }
  return { id: row.id, customerId: customer, amountMinor: row.amount, currency: row.currency,
    attemptId: metadata.alprax_attempt_id, ownerId: metadata.alprax_owner_id, status: row.status };
}

/** Inject an authenticated server SDK client; this module never constructs one or reads secrets. */
export function createStripeRecoveryProvider(client: StripeRecoveryClient, context: ProviderContext): Pick<RecoveryDependencies, 'create' | 'retrieve'> & {
  retrieveConfirmation(id: string): Promise<ConfirmationEvidence>;
} {
  if (!context || !/^acct_[a-zA-Z0-9]+$/.test(context.accountId) || typeof context.livemode !== 'boolean') {
    throw new Error('Invalid provider context');
  }
  const expected = { accountId: context.accountId, livemode: context.livemode };
  // Snapshot capabilities; the server must still supply one immutable authenticated SDK scope.
  const currentAccount = client.currentAccount.bind(client);
  const create = client.paymentIntents.create.bind(client.paymentIntents);
  const retrieve = client.paymentIntents.retrieve.bind(client.paymentIntents);
  const verifyAccount = async () => {
    const account = record(await currentAccount());
    if (account.object !== 'account' || account.id !== expected.accountId) throw new Error('Provider account mismatch');
  };
  return {
    async retrieveConfirmation(id) {
      try {
        if (!matches(id, paymentId)) throw new Error('Invalid provider ID');
        await verifyAccount();
        const raw = record(await retrieve(id));
        const payment = parse(raw, expected.livemode);
        if (raw.object !== 'payment_intent' || payment.id !== id || payment.status !== 'succeeded'
          || typeof raw.amount_received !== 'number' || !Number.isSafeInteger(raw.amount_received)
          || raw.amount_received !== payment.amountMinor) throw new Error('Incomplete receipt');
        return { ...payment, amountReceivedMinor: raw.amount_received };
      } catch { throw new Error('Provider confirmation requires reconciliation'); }
    },
    async create(input, idempotencyKey) {
      try {
        const expectedInput = { ...input, metadata: { ...input.metadata } };
        if (!Number.isSafeInteger(expectedInput.amountMinor) || expectedInput.amountMinor <= 0 || expectedInput.amountMinor > 100000000
          || expectedInput.currency !== 'usd' || !matches(expectedInput.customerId, customerId)
          || !matches(expectedInput.metadata?.attemptId, uuid) || !matches(expectedInput.metadata?.ownerId, uuid)
          || idempotencyKey !== `alprax-attempt-v1:${expectedInput.metadata.attemptId}`) throw new Error('Invalid creation input');
        await verifyAccount();
        const result = parse(await create({
          amount: expectedInput.amountMinor, currency: expectedInput.currency, customer: expectedInput.customerId, confirm: false,
          metadata: { alprax_attempt_id: expectedInput.metadata.attemptId, alprax_owner_id: expectedInput.metadata.ownerId },
        }, { idempotencyKey }), expected.livemode);
        if (result.customerId !== expectedInput.customerId || result.amountMinor !== expectedInput.amountMinor
          || result.currency !== expectedInput.currency || result.attemptId !== expectedInput.metadata.attemptId
          || result.ownerId !== expectedInput.metadata.ownerId) throw new Error('Provider evidence mismatch');
        return result;
      } catch {
        // SDK errors may carry request bodies or client secrets; never propagate their details.
        throw new Error('Provider creation requires recovery');
      }
    },
    async retrieve(id) {
      try {
        if (!matches(id, paymentId)) throw new Error('Invalid provider ID');
        await verifyAccount();
        const result = parse(await retrieve(id), expected.livemode);
        if (result.id !== id) throw new Error('Provider ID mismatch');
        return result;
      } catch {
        throw new Error('Provider retrieval requires recovery');
      }
    },
  };
}
