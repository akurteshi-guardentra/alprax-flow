// What the outage check looks at, and when it speaks up. No Cloudflare code here, so
// scripts/verify/outage-check.test.mjs can run it.

/** The parts that must answer, each with an answer that only a working part gives. */
export const parts = env => [
  { name: 'website', url: `${env.SITE}/version.json`, good: (status, text) => status === 200 && text.includes('"commit"') },
  { name: 'sign-in', url: `${env.SUPABASE}/auth/v1/health`, good: status => status === 200 },
  // Signed-out visitors may read nothing. That refusal comes from the database itself.
  { name: 'database', url: `${env.SUPABASE}/rest/v1/profiles?select=id&limit=1`, good: (status, text) => status === 401 && text.includes('42501') },
  { name: 'wallet server', url: `${env.SUPABASE}/functions/v1/wallet-encryption-key`, method: 'POST', good: status => status === 401 },
];

/** The names of the parts that don't work now. Each gets a second try. */
export async function look(env, send = fetch, wait = ms => new Promise(done => setTimeout(done, ms))) {
  const works = async ({ url, method = 'GET', good }) => {
    try {
      const answer = await send(url, { method, headers: { apikey: env.SUPABASE_KEY, 'User-Agent': 'alprax-watch' }, signal: AbortSignal.timeout(10_000) });
      return good(answer.status, await answer.text());
    } catch { return false; }
  };
  const results = await Promise.all(parts(env).map(async part => {
    if (await works(part)) return null;
    await wait(5_000);
    return await works(part) ? null : part.name;
  }));
  return results.filter(Boolean);
}

const REMIND = 6 * 60 * 60_000;

/** The next state, and the message to send, if any. A part must fail in two checks in a row. */
export function decide(before, down, now) {
  const { failing = [], since = null, told = null } = before ?? {};
  const lasting = down.filter(name => failing.includes(name));
  const state = { at: now, failing: down, since, told };
  if (since === null) {
    if (lasting.length === 0) return { state };
    return { state: { ...state, since: now, told: now }, message: `Alprax is not working: ${lasting.join(', ')}. I check again every 5 minutes.` };
  }
  if (down.length === 0) {
    return { state: { ...state, since: null, told: null }, message: `Alprax works again. It was down for about ${Math.max(5, Math.round((now - since) / 60_000))} minutes.` };
  }
  if (now - told >= REMIND) return { state: { ...state, told: now }, message: `Alprax is still not working: ${down.join(', ')}.` };
  return { state };
}
