import { createVerifiedOwnerVerifier, type VerifiedAuthClient } from './payment-identity-adapter.ts';
import type { AttemptRpc } from './payment-attempt-repository.ts';

const network = 'Test SDF Network ; September 2015';
const unavailable = () => new Error('Wallet identity unavailable');

/** Server-only candidate. RPC must target the private Stellar contract using a
 * trusted backend role. Mapping provisioning remains a separate release gate.
 * The source is a selector, never evidence of ownership. */
export function createStellarIdentityVerifier(client: VerifiedAuthClient, rpc: AttemptRpc) {
  const verifyOwner = createVerifiedOwnerVerifier(client);
  return async (token: string, source: string, assertCurrent: () => void) => {
    try {
      assertCurrent();
      if (typeof source !== 'string' || !/^G[A-Z2-7]{55}$/.test(source)) throw unavailable();
      const ownerId = await verifyOwner(token);
      assertCurrent();
      if (!ownerId) throw unavailable();
      const result = await rpc('resolve_wallet', { p_owner: ownerId, p_network: network, p_source: source });
      assertCurrent();
      if (!result || result.error !== null || !Array.isArray(result.data) || result.data.length !== 1) throw unavailable();
      const row = result.data[0];
      if (!row || typeof row !== 'object' || Array.isArray(row)
        || row.owner_id !== ownerId || row.network !== network || row.source !== source) throw unavailable();
      return Object.freeze({ ownerId, source, assertCurrent });
    } catch { throw unavailable(); }
  };
}
