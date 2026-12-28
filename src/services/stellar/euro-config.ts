/** Dev-only switch for test euros: the public key of Alprax's testnet account, which
 * issues them. Set only for the dev site. Without it a build can't open accounts or
 * send. Kept apart from ./euro-client, which brings the whole Stellar SDK. */
export function readEuroIssuer(env: { VITE_ENABLE_TEST_PAYMENTS?: string; VITE_STELLAR_TREASURY_KEY?: string }): string | null {
  const key = env.VITE_STELLAR_TREASURY_KEY?.trim();
  return env.VITE_ENABLE_TEST_PAYMENTS === 'true' && key && /^G[A-Z2-7]{55}$/.test(key) ? key : null;
}
export const euroIssuer = readEuroIssuer(import.meta.env);
export const eurosEnabled = euroIssuer !== null;
