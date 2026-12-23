/** Supabase project for this build. Set per environment (dev, prod) through
 * VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY; host variables override .env.
 * Both values are public. There is no fallback project, so a misconfigured
 * build fails at startup instead of silently using another environment's data.
 */
export function readSupabaseConfig(env: { VITE_SUPABASE_URL?: string; VITE_SUPABASE_PUBLISHABLE_KEY?: string }) {
  const url = env.VITE_SUPABASE_URL?.trim();
  const publishableKey = env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim();
  if (!url || !publishableKey) {
    throw new Error('Missing VITE_SUPABASE_URL or VITE_SUPABASE_PUBLISHABLE_KEY');
  }
  return { url, publishableKey };
}

export const { url: SUPABASE_URL, publishableKey: SUPABASE_PUBLISHABLE_KEY } = readSupabaseConfig(import.meta.env);
