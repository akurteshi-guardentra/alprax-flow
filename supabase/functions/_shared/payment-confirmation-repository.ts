import type { AttemptRpc } from './payment-attempt-repository.ts';
import type { ProviderPayment } from './payment-recovery.ts';

export interface ConfirmationEvidence extends ProviderPayment { amountReceivedMinor: number }
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const matches = (value: unknown, pattern: RegExp): value is string => typeof value === 'string' && pattern.test(value);
const failure = () => new Error('Payment confirmation requires reconciliation');

/** Backend-only candidate. Evidence must come from authenticated provider retrieval,
 * including amount_received; never populate it from a browser body or infer receipt from amount.
 * SQL checks the persisted owner/binding/amount and commits confirmation atomically.
 */
export function createConfirmationRepository(rpc: AttemptRpc) {
  return {
    async confirm(ownerId: string, attemptId: string, evidence: ConfirmationEvidence):
    Promise<{ fundingId: string; state: 'pending_settlement' }> {
      try {
        if (!matches(ownerId, uuid) || !matches(attemptId, uuid) || !evidence
          || evidence.ownerId !== ownerId || evidence.attemptId !== attemptId
          || !matches(evidence.id, /^pi_[a-zA-Z0-9]+$/) || !matches(evidence.customerId, /^cus_[a-zA-Z0-9]+$/)
          || !Number.isSafeInteger(evidence.amountMinor) || evidence.amountMinor <= 0 || evidence.amountMinor > 100000000
          || evidence.amountReceivedMinor !== evidence.amountMinor
          || evidence.currency !== 'usd' || evidence.status !== 'succeeded') throw failure();
        const result = await rpc('confirm_provider_payment', {
          p_attempt: attemptId, p_owner: ownerId, p_provider: evidence.id,
          p_customer: evidence.customerId, p_amount: evidence.amountMinor,
          p_received: evidence.amountReceivedMinor, p_currency: evidence.currency, p_status: evidence.status,
        });
        if (!result || result.error !== null || !matches(result.data, uuid)) throw failure();
        return { fundingId: result.data, state: 'pending_settlement' };
      } catch { throw failure(); }
    },
  };
}
