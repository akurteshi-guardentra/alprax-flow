/** Arguments for the record_order_payment database function. */
export interface OrderPaymentArgs {
  p_order: string; p_owner: string; p_provider: string; p_amount: number; p_received: number;
  p_currency: string; p_status: string; p_method: string | null;
}
export class PaymentMismatchError extends Error {
  constructor() { super('Payment does not match this order'); this.name = 'PaymentMismatchError'; }
}
type Row = Record<string, unknown>;
const isRow = (value: unknown): value is Row => value !== null && typeof value === 'object' && !Array.isArray(value);
const isAmount = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

/** Check a PaymentIntent fetched from Stripe (with latest_charge expanded) against
 * the signed-in user, and build the database call. The database checks it against the
 * order itself. Never pass anything here that came from the request body as `intent`.
 */
export function orderPaymentArgs(ownerId: string, orderId: string, requestedId: string, intent: unknown): OrderPaymentArgs {
  if (!isRow(intent) || intent.id !== requestedId || !isRow(intent.metadata) || intent.metadata.user_id !== ownerId
    || !isAmount(intent.amount) || intent.amount === 0 || typeof intent.currency !== 'string'
    || typeof intent.status !== 'string') throw new PaymentMismatchError();
  const received = intent.amount_received;
  if (!isAmount(received)) throw new PaymentMismatchError();
  if (intent.status === 'succeeded') {
    const charge = intent.latest_charge;
    // A refunded or disputed payment still reports "succeeded" on the intent.
    if (received !== intent.amount || !isRow(charge) || charge.paid !== true || charge.refunded !== false
      || charge.amount_refunded !== 0 || charge.disputed !== false) throw new PaymentMismatchError();
  }
  const methods = intent.payment_method_types;
  return {
    p_order: orderId, p_owner: ownerId, p_provider: requestedId, p_amount: intent.amount, p_received: received,
    p_currency: intent.currency.toLowerCase(), p_status: intent.status,
    p_method: Array.isArray(methods) && typeof methods[0] === 'string' ? methods[0] : null,
  };
}
