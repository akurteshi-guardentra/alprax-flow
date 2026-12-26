import { SUPABASE_URL } from '@/config/supabase';
import { browserWalletDependencies } from './authenticated-wallet';
import { createDurableReviewedPayment } from './durable-reviewed-payment';
import { OWNERSHIP_HOME_DOMAIN } from './ownership-domain';
import { proveWalletOwnership } from './ownership-client';
import { createPaymentTransport } from './payment-transport';
import { settleSavedPayment } from './saved-payment';

/** Dev-only switch for sending test XLM. Both values are set only for the dev
 * site, so every other build has no way to send.
 */
export function readTestPaymentConfig(env: { VITE_ENABLE_TEST_PAYMENTS?: string; VITE_STELLAR_AUTH_KEY?: string }, supabaseUrl: string) {
  const serverKey = env.VITE_STELLAR_AUTH_KEY?.trim();
  if (env.VITE_ENABLE_TEST_PAYMENTS !== 'true' || !serverKey) return null;
  const base = `${new URL(supabaseUrl).origin}/functions/v1/stellar-payments`;
  return Object.freeze({
    reserveUrl: `${base}/reserve`, recoverUrl: `${base}/recover`,
    ownership: { challengeUrl: `${base}/ownership/challenge`, completeUrl: `${base}/ownership/complete`,
      serverKey, homeDomain: OWNERSHIP_HOME_DOMAIN, webAuthDomain: new URL(supabaseUrl).host },
  });
}

const config = readTestPaymentConfig(import.meta.env, SUPABASE_URL);
export const testPaymentsEnabled = config !== null;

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
