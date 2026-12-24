import { Networks, StrKey } from '@stellar/stellar-sdk';
import { createVerifiedOwnerVerifier, type VerifiedAuthClient } from '../../../supabase/functions/_shared/payment-identity-adapter.ts';
import type { AttemptRpc } from '../../../supabase/functions/_shared/payment-attempt-repository.ts';

const unresolved = () => ({ status: 'unresolved' as const });
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Read-only persisted outcome; never a fresh proof, retry or signing grant. */
export function createWalletOwnershipStatus(auth: VerifiedAuthClient, rpc: AttemptRpc) {
  const verifyOwner = createVerifiedOwnerVerifier(auth);
  return async (request: { token: string; challengeId: string; source: string; signal: AbortSignal }) => {
    let closed = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let detach: (() => void) | undefined;
    try {
      const { token, challengeId, source, signal } = request;
      const current = () => { if (closed || signal.aborted) throw new Error('Status unavailable'); };
      current();
      if (!uuid.test(challengeId) || !StrKey.isValidEd25519PublicKey(source)) return unresolved();
      const stopped = new Promise<ReturnType<typeof unresolved>>(resolve => {
        const stop = () => { closed = true; resolve(unresolved()); };
        signal.addEventListener('abort', stop, { once: true });
        detach = () => signal.removeEventListener('abort', stop);
        timer = setTimeout(stop, 15000);
      });
      const work = async () => {
        const ownerId = await verifyOwner(token); current();
        if (!ownerId) return unresolved();
        const result = await rpc('read_wallet_provisioning', { p_owner: ownerId, p_id: challengeId, p_source: source });
        current();
        if (result.error !== null || !Array.isArray(result.data) || result.data.length !== 1) return unresolved();
        const row = result.data[0];
        if (!row || row.challenge_id !== challengeId || row.owner_id !== ownerId || row.source !== source
          || row.network !== Networks.TESTNET || typeof row.consumed_at !== 'string'
          || !Number.isFinite(Date.parse(row.consumed_at)) || Date.parse(row.consumed_at) > Date.now()) return unresolved();
        if (await verifyOwner(token) !== ownerId) return unresolved();
        current();
        return { status: 'provisioned' as const, source, challengeId };
      };
      return await Promise.race([work(), stopped]);
    } catch { return unresolved(); }
    finally {
      closed = true;
      if (timer !== undefined) clearTimeout(timer);
      detach?.();
    }
  };
}
