import { deriveTestnetReservation } from './reservation-intent';
import type { StellarAttempt } from './attempt-journal';

type Review = Parameters<typeof deriveTestnetReservation>[1];
type Dependencies = {
  /** Authenticated trusted endpoint; raw response remains untrusted. No retries. */
  reserve: (envelope: string, review: Review) => Promise<unknown>;
  assertCurrent: () => void;
  nowSeconds: () => number;
  /** Retain validated identity for exact-ID recovery; never grants a new send. */
  onReserved?: (receipt: Readonly<{ attemptId: string; hash: string }>) => void;
};

/** One reviewed operation per instance. Replays or ambiguous responses cannot
 * authorize another signature. Caller must retain recovery hold on any failure.
 * This does not retrieve credentials or replace current wallet ownership checks.
 */
export function createDurablePaymentCheckpoint(review: Review, dependencies: Dependencies) {
  const expected = { source: review.source, destination: review.destination,
    amount: review.amount, maxFeeStroops: review.maxFeeStroops };
  const { reserve, assertCurrent, nowSeconds, onReserved } = dependencies;
  let used = false;
  return async (attempt: StellarAttempt, envelope: string): Promise<() => void> => {
    try {
      if (used) throw new Error('Used');
      used = true;
      assertCurrent();
      const intent = deriveTestnetReservation(envelope, expected, nowSeconds());
      if (attempt.hash !== intent.hash || attempt.network !== intent.network || attempt.source !== intent.source
        || attempt.destination !== intent.destination || attempt.amount !== expected.amount) throw new Error('Mismatch');
      const response = await reserve(envelope, { ...expected });
      assertCurrent();
      if (!response || typeof response !== 'object' || Array.isArray(response)) throw new Error('Unavailable');
      const value = response as Record<string, unknown>;
      if (value.kind !== 'reserved' || typeof value.attemptId !== 'string'
        || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value.attemptId)
        || !value.intent || typeof value.intent !== 'object' || Array.isArray(value.intent)) throw new Error('Unavailable');
      const stored = value.intent as Record<string, unknown>;
      for (const [key, field] of Object.entries(intent)) if (stored[key] !== field) throw new Error('Mismatch');
      const guard = () => {
        assertCurrent();
        const now = nowSeconds();
        if (!Number.isSafeInteger(now) || now < 0 || BigInt(now) >= BigInt(intent.maxTime)) {
          throw new Error('Payment reservation expired; recovery required');
        }
      };
      guard();
      onReserved?.(Object.freeze({ attemptId: value.attemptId, hash: intent.hash }));
      guard();
      return guard;
    } catch { throw new Error('Payment reservation unavailable; recovery required'); }
  };
}
