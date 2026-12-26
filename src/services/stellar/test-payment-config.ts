import { SUPABASE_URL } from '@/config/supabase';
import { OWNERSHIP_HOME_DOMAIN } from './ownership-domain';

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

export const testPaymentConfig = readTestPaymentConfig(import.meta.env, SUPABASE_URL);
export const testPaymentsEnabled = testPaymentConfig !== null;
