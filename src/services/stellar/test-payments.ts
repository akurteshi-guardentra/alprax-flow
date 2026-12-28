import { browserWalletDependencies } from './authenticated-wallet';
import { createDurableReviewedPayment } from './durable-reviewed-payment';
import { proveWalletOwnership } from './ownership-client';
import { createPaymentTransport } from './payment-transport';
import { settleSavedPayment } from './saved-payment';
import { testPaymentConfig as config } from './test-payment-config';

export { testPaymentsEnabled } from './test-payment-config';

type Request = Parameters<typeof createDurableReviewedPayment>[0];
const proven = new Set<string>();

/** Send one reviewed test payment and wait for the ledger's answer. */
export async function sendTestPayment(request: Readonly<Request>, assertCurrentReview: () => void, signal: AbortSignal) {
  if (!config) throw new Error('Test payments are off');
  const wallet = browserWalletDependencies(assertCurrentReview);
  const key = `${request.ownerId}:${request.source}`;
  if (!proven.has(key)) {
    await proveWalletOwnership(request.ownerId, request.source, config.ownership, wallet, signal);
    proven.add(key);
  }
  return createDurableReviewedPayment(request, {
    wallet, transport: createPaymentTransport(config), signal, assertCurrentReview,
  }).confirm();
}

/** Outcome of the test payment saved in this browser, or null if there is none. */
export function checkTestPayment(ownerId: string, source: string, assertSelectedAccount: () => void, signal: AbortSignal) {
  if (!config) throw new Error('Test payments are off');
  return settleSavedPayment(ownerId, source,
    { ...browserWalletDependencies(assertSelectedAccount), transport: createPaymentTransport(config) }, signal);
}
