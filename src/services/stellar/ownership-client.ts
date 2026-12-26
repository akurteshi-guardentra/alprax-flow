import { signAuthenticatedWalletOwnership } from './authenticated-ownership-signing';
import { captureWalletSession } from './wallet-session';

type SigningDependencies = Parameters<typeof signAuthenticatedWalletOwnership>[2];
/** From application configuration, never from a server reply. */
type Configuration = { challengeUrl: string; completeUrl: string; serverKey: string; homeDomain: string; webAuthDomain: string };

/** Proves to the server that this user controls the wallet: get a challenge,
 * sign it in the browser, send it back. The challenge is never a payment.
 */
export async function proveWalletOwnership(ownerId: string, source: string, config: Configuration,
  deps: SigningDependencies, signal: AbortSignal, fetcher: typeof fetch = fetch): Promise<void> {
  const scope = await captureWalletSession(deps.client.auth, ownerId, signal);
  const post = async (url: string, body: object) => {
    await scope.assertOwner(); deps.assertSelectedAccount();
    const response = await fetcher(url, { method: 'POST', redirect: 'error', credentials: 'omit', cache: 'no-store',
      signal: AbortSignal.any([signal, AbortSignal.timeout(20000)]),
      headers: { Authorization: `Bearer ${scope.accessToken()}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body) });
    if (response.status !== 200) throw new Error('Wallet verification unavailable');
    const text = await response.text();
    if (text.length > 32768) throw new Error('Wallet verification unavailable');
    await scope.assertOwner(); deps.assertSelectedAccount();
    return JSON.parse(text) as Record<string, unknown>;
  };
  try {
    const challenge = await post(config.challengeUrl, { source });
    if (challenge.status !== 'issued' || typeof challenge.challengeId !== 'string' || typeof challenge.envelope !== 'string') {
      throw new Error('Wallet verification unavailable');
    }
    const { serverKey, homeDomain, webAuthDomain } = config;
    const envelope = await signAuthenticatedWalletOwnership({ ownerId, source, envelope: challenge.envelope },
      { serverKey, homeDomain, webAuthDomain }, deps);
    const result = await post(config.completeUrl, { source, challengeId: challenge.challengeId, envelope });
    if (result.status !== 'provisioned' || result.source !== source) throw new Error('Wallet verification unavailable');
  } finally { scope.close(); }
}
