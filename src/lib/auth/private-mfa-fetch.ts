/** Unwired transport boundary: private MFA clients must never rotate refresh tokens.
 * Trusted composition must supply this as the SDK's sole fetch implementation.
 * This does not coordinate the application's other clients or authorize publication.
 */
export function createPrivateMfaFetch(authUrl: string, transport: typeof fetch): typeof fetch {
  const base = new URL(authUrl);
  if (base.protocol !== 'https:' || base.username || base.password || base.search || base.hash) {
    throw new Error('Private authentication transport unavailable');
  }
  const prefix = base.pathname.replace(/\/$/, '');
  return async (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
    const userRead = method === 'GET' && url.pathname === `${prefix}/user`;
    const mfaPost = method === 'POST' && new RegExp(`^${prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/factors/[a-zA-Z0-9_-]+/(challenge|verify)$`).test(url.pathname);
    if (url.origin !== base.origin || url.username || url.password || url.search || url.hash || (!userRead && !mfaPost)) {
      // A terminal response prevents SDK network-error retries of forbidden refresh.
      return new Response(JSON.stringify({ message: 'Private authentication transport unavailable' }), {
        status: 403, headers: { 'Content-Type': 'application/json' },
      });
    }
    return transport(input, { ...init, redirect: 'error' });
  };
}
