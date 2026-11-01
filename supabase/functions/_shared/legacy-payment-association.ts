type Row = Record<string, unknown>;
type ReviewResult = { kind: 'review_candidate'; ownerId: string; orderId: string;
  paymentIntentId: string; providerId: string; amountMinor: number; currency: 'usd' }
  | { kind: 'reconciliation_required'; reason: 'invalid_snapshot' | 'ambiguous_order' | 'ambiguous_intent' | 'evidence_mismatch' | 'existing_funding' };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const isUuid = (v: unknown): v is string => typeof v === 'string' && uuid.test(v);
const rows = (v: unknown): v is Row[] => Array.isArray(v) && v.every(x => x !== null && typeof x === 'object' && !Array.isArray(x));
const reject = (reason: Extract<ReviewResult, { kind: 'reconciliation_required' }>['reason']): ReviewResult => ({kind:'reconciliation_required',reason});

/** Non-mutating triage only. Caller must supply a complete snapshot including
 * cross-owner references. A candidate is not authority to import, charge or settle:
 * legacy rows may be browser-writable and this snapshot is not locked or verified.
 */
export function classifyLegacyAssociation(input: {
  ownerId: string; orderId: string; orders: unknown; paymentIntents: unknown; funding: unknown;
}): ReviewResult {
  if (!input || !isUuid(input.ownerId) || !isUuid(input.orderId)
    || !rows(input.orders) || !rows(input.paymentIntents) || !rows(input.funding)) return reject('invalid_snapshot');
  const {ownerId,orderId,orders,paymentIntents,funding}=input;
  // Require canonical lowercase UUIDs so raw comparisons cannot miss equivalent IDs.
  // Fail closed on incomplete identities, even when a malformed row appears unrelated.
  if (orders.some(r => !isUuid(r.id) || !isUuid(r.user_id) || typeof r.stripe_session_id !== 'string')
    || paymentIntents.some(r => !isUuid(r.id) || !isUuid(r.user_id) || typeof r.stripe_payment_intent_id !== 'string')
    || funding.some(r => !isUuid(r.id) || !isUuid(r.user_id) || (r.payment_intent_id !== null && !isUuid(r.payment_intent_id)))) return reject('invalid_snapshot');
  const selected=orders.filter(r=>r.id===orderId);
  if (selected.length!==1) return reject('ambiguous_order');
  const order=selected[0];
  if (orders.filter(r=>r.stripe_session_id===order.stripe_session_id).length!==1) return reject('ambiguous_order');
  const intents=paymentIntents.filter(r=>r.stripe_payment_intent_id===order.stripe_session_id);
  if (intents.length!==1 || paymentIntents.filter(r=>r.id===intents[0].id).length!==1) return reject('ambiguous_intent');
  const intent=intents[0];
  if (order.user_id!==ownerId || intent.user_id!==ownerId
    || !/^pi_[a-zA-Z0-9]+$/.test(order.stripe_session_id as string)
    || order.currency!=='usd' || intent.currency!=='usd'
    || typeof order.amount!=='number' || !Number.isSafeInteger(order.amount) || order.amount<=0 || order.amount>100000000
    || intent.amount!==order.amount) return reject('evidence_mismatch');
  if (funding.some(r=>r.payment_intent_id===intent.id || r.payment_intent_id===orderId
    || (r.payment_intent_id===null && r.user_id===ownerId))) return reject('existing_funding');
  return {kind:'review_candidate',ownerId,orderId,paymentIntentId:intent.id as string,
    providerId:order.stripe_session_id as string,amountMinor:order.amount,currency:'usd'};
}
