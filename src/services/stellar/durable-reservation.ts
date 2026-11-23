import { deriveTestnetReservation } from './reservation-intent';

type Input = { envelope: string; review: Parameters<typeof deriveTestnetReservation>[1] };
type Dependencies = {
  /** Trusted server boundary: verify identity and wallet mapping, never client claims. */
  authenticate: () => Promise<{ ownerId: string; source: string; assertCurrent: () => void }>;
  /** Private candidate schema transport, never a browser service-role client. */
  rpc: (name: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }>;
  nowSeconds: () => number;
};
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const unavailable = () => new Error('Payment reservation unavailable');
function single(data: unknown): Record<string, unknown> {
  if (!Array.isArray(data) || data.length !== 1 || !data[0] || typeof data[0] !== 'object') throw unavailable();
  return data[0];
}
function integer(value: unknown): string {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) return String(value);
  if (typeof value === 'string' && /^[1-9]\d{0,19}$/.test(value)) return value;
  throw unavailable();
}

/** Unwired server adapter candidate. A reserved result is persistence evidence,
 * not a signing capability; the controller must still enforce one-use confirmation.
 */
export async function reserveDurableTestnetPayment(input: Input, deps: Dependencies) {
  let writeStarted = false;
  try {
    const envelope = input.envelope;
    const review = { source: input.review.source, destination: input.review.destination,
      amount: input.review.amount, maxFeeStroops: input.review.maxFeeStroops };
    const identity = await deps.authenticate();
    const ownerId = identity.ownerId, source = identity.source;
    identity.assertCurrent();
    if (typeof ownerId !== 'string' || !uuid.test(ownerId) || source !== review.source) throw unavailable();
    const intent = deriveTestnetReservation(envelope, review, deps.nowSeconds());
    identity.assertCurrent();
    writeStarted = true;
    const response = await deps.rpc('reserve_attempt', { p_owner: ownerId, p_network: intent.network,
      p_source: source, p_destination: intent.destination, p_hash: intent.hash,
      p_amount: intent.amountStroops, p_fee: intent.maxFeeStroops,
      p_sequence: intent.sourceSequence, p_max_time: intent.maxTime });
    identity.assertCurrent();
    if (response.error !== null) throw unavailable();
    const reservation = single(response.data);
    if (typeof reservation.attempt_id !== 'string' || !uuid.test(reservation.attempt_id)
      || typeof reservation.newly_reserved !== 'boolean') throw unavailable();
    const attemptId = reservation.attempt_id;
    const newlyReserved = reservation.newly_reserved;
    const read = await deps.rpc('read_attempt', { p_owner: ownerId, p_id: attemptId });
    identity.assertCurrent();
    if (read.error !== null) throw unavailable();
    const stored = single(read.data);
    if (stored.id !== attemptId || stored.owner_id !== ownerId || stored.source !== source
      || stored.network !== intent.network) throw unavailable();
    if (!newlyReserved) return { kind: 'recovery-required' as const, attemptId };
    const now = deps.nowSeconds();
    if (stored.state !== 'reserved' || stored.ledger !== null || stored.hash !== intent.hash
      || stored.destination !== intent.destination || integer(stored.amount_stroops) !== intent.amountStroops
      || integer(stored.max_fee_stroops) !== intent.maxFeeStroops
      || integer(stored.source_sequence) !== intent.sourceSequence || integer(stored.max_time) !== intent.maxTime
      || !Number.isSafeInteger(now) || now < 0 || BigInt(now) >= BigInt(intent.maxTime)) throw unavailable();
    identity.assertCurrent();
    return { kind: 'reserved' as const, attemptId, intent };
  } catch {
    // A lost write/read response must never trigger a second reservation or send.
    if (writeStarted) return { kind: 'recovery-required' as const };
    throw unavailable();
  }
}
