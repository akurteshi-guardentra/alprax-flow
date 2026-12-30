/** Off unless the dev site was built with supabase/real-money-test/switch.json on: the
 * public key of Alprax's real-money account. Kept apart, so that no Stellar code loads. */
export function readRealMoneyKey(env: { VITE_REAL_MONEY_TEST_KEY?: string }): string | null {
  const key = env.VITE_REAL_MONEY_TEST_KEY?.trim();
  return key && /^G[A-Z2-7]{55}$/.test(key) ? key : null;
}
export const realMoneyKey = readRealMoneyKey(import.meta.env);
