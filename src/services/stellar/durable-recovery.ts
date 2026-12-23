import { validateDurableLedgerEvidence } from './durable-ledger-evidence';
import { Networks } from '@stellar/stellar-sdk';

type Rpc = (name: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }>;
type Dependencies = {
  authenticate: () => Promise<{ ownerId: string; source: string; assertCurrent: () => void }>;
  /** Private owner-scoped reader. Never a browser service-role client. */
  read: Rpc;
  /** Separate trusted confirmation transport; do not expose this role to callers. */
  confirm: Rpc;
  /** Server-controlled fixed TESTNET transport, never caller-supplied evidence. */
  lookupTestnet: (hash: string) => Promise<unknown>;
};
const network = Networks.TESTNET;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const unresolved = () => ({ status: 'unresolved' as const });
const unavailable = () => new Error('Payment recovery unavailable');

/** Find an unresolved attempt after a lost reservation response. Absence is
 * deliberately unresolved, never permission to sign or reserve another payment.
 */
export async function recoverPendingDurableTestnetPayment(deps: Dependencies) {
  try {
    const identity = await deps.authenticate();
    const ownerId = identity.ownerId, source = identity.source;
    identity.assertCurrent();
    if (typeof ownerId !== 'string' || !uuid.test(ownerId) || !/^G[A-Z2-7]{55}$/.test(source)) return unresolved();
    const response = await deps.read('read_reserved_attempt', { p_owner: ownerId, p_network: network, p_source: source });
    identity.assertCurrent();
    if (response.error !== null) return unresolved();
    const row = single(response.data);
    if (typeof row.id !== 'string' || !uuid.test(row.id) || row.owner_id !== ownerId
      || row.source !== source || row.network !== network || row.state !== 'reserved' || row.ledger !== null) return unresolved();
    const attemptId = row.id;
    // Reuse verified scalar identity, not mutable provider data or a new session.
    // The inner read revalidates the exact saved row before ledger lookup.
    return await recoverDurableTestnetPayment(attemptId, { ...deps, authenticate: async () => {
      identity.assertCurrent();
      return { ownerId, source, assertCurrent: () => identity.assertCurrent() };
    } });
  } catch { return unresolved(); }
}
function single(data: unknown) {
  if (!Array.isArray(data) || data.length !== 1 || !data[0] || typeof data[0] !== 'object' || Array.isArray(data[0])) throw unavailable();
  return data[0] as Record<string, unknown>;
}
function integer(value: unknown) {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) return String(value);
  if (typeof value === 'string' && /^[1-9]\d{0,19}$/.test(value)) return value;
  throw unavailable();
}
/** Unwired trusted-server candidate. Reads/confirmation only: no decrypt, sign,
 * reserve, submit, clear or retry capability. Missing evidence stays unresolved.
 */
export async function recoverDurableTestnetPayment(attemptId: string, deps: Dependencies) {
  try {
    if (typeof attemptId !== 'string' || !uuid.test(attemptId)) return unresolved();
    const identity = await deps.authenticate();
    const ownerId = identity.ownerId, source = identity.source;
    identity.assertCurrent();
    if (typeof ownerId !== 'string' || !uuid.test(ownerId) || !/^G[A-Z2-7]{55}$/.test(source)) return unresolved();
    const read = await deps.read('read_attempt', { p_owner: ownerId, p_id: attemptId });
    identity.assertCurrent();
    if (read.error !== null) return unresolved();
    const row = single(read.data);
    if (row.id !== attemptId || row.owner_id !== ownerId || row.source !== source || row.network !== network
      || typeof row.hash !== 'string' || !/^[a-f0-9]{64}$/.test(row.hash) || typeof row.destination !== 'string'
      || !['reserved', 'confirmed', 'failed'].includes(String(row.state))) return unresolved();
    // Copy scalar fields before network awaits: retained mutable transport objects
    // must not substitute the intended payment or result while lookup is pending.
    const intent = Object.freeze({ network, source, destination: row.destination, hash: row.hash,
      amountStroops: integer(row.amount_stroops), maxFeeStroops: integer(row.max_fee_stroops),
      sourceSequence: integer(row.source_sequence), maxTime: integer(row.max_time) });
    const state = row.state, ledger = row.ledger;
    if (state === 'reserved' ? ledger !== null : typeof ledger !== 'number' || !Number.isInteger(ledger) || ledger <= 0) return unresolved();
    identity.assertCurrent();
    const observation = await deps.lookupTestnet(intent.hash);
    identity.assertCurrent();
    const evidence = validateDurableLedgerEvidence(intent, observation);
    if (!evidence || (state !== 'reserved' && (state !== evidence.state || ledger !== evidence.ledger))) return unresolved();
    identity.assertCurrent();
    // SQL revalidates and locks the CURRENT owned mapping and exact attempt.
    // This also rechecks terminal replays after mapping changes during lookup.
    const result = await deps.confirm('confirm_attempt', { p_owner: ownerId, p_id: attemptId,
      p_network: network, p_source: source, p_hash: intent.hash, p_state: evidence.state, p_ledger: evidence.ledger });
    identity.assertCurrent();
    if (result.error !== null) return unresolved();
    const saved = single(result.data);
    if (saved.id !== attemptId || saved.owner_id !== ownerId || saved.network !== network || saved.source !== source
      || saved.hash !== intent.hash || saved.destination !== intent.destination
      || integer(saved.amount_stroops) !== intent.amountStroops || integer(saved.max_fee_stroops) !== intent.maxFeeStroops
      || integer(saved.source_sequence) !== intent.sourceSequence || integer(saved.max_time) !== intent.maxTime
      || saved.state !== evidence.state || saved.ledger !== evidence.ledger) return unresolved();
    identity.assertCurrent();
    return Object.freeze({ status: evidence.state, attemptId, hash: intent.hash, ledger: evidence.ledger });
  } catch {
    // Includes a committed confirmation with a lost response. Never undo or resend.
    return unresolved();
  }
}
