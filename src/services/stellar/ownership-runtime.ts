import { StrKey } from '@stellar/stellar-sdk';
import { createVerifiedOwnerVerifier, type VerifiedAuthClient } from '../../../supabase/functions/_shared/payment-identity-adapter.ts';
import type { AttemptRpc } from '../../../supabase/functions/_shared/payment-attempt-repository.ts';
import { createTestnetAccountLookup } from './testnet-account-lookup';
import { verifyWalletOwnershipProof } from './wallet-ownership-proof';

type Configuration = { auth: VerifiedAuthClient; rpc: AttemptRpc; serverKey: string;
  homeDomain: string; webAuthDomain: string; nowMs: () => number; fetcher?: typeof fetch };
type Request = { token: string; challengeId: string; source: string; envelope: string; signal: AbortSignal };
const unresolved = () => ({ status: 'unresolved' as const });
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Private server candidate. No existing wallet mapping is trusted as proof.
 * Provisioning acknowledges account control at observation time, not payment
 * authorization or permanent signer authority. Never submits a transaction.
 */
export function createWalletOwnershipRuntime(config: Configuration) {
  const { rpc, nowMs, serverKey, homeDomain, webAuthDomain } = config;
  const verifyOwner = createVerifiedOwnerVerifier(config.auth);
  const lookup = createTestnetAccountLookup(config.fetcher);
  return async (request: Request) => {
    let closed = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let detach: (() => void) | undefined;
    try {
      const { token, challengeId, source, envelope, signal } = request;
      const current = () => { if (closed || signal.aborted) throw new Error('Ownership unavailable'); };
      current();
      if (!uuid.test(challengeId) || !StrKey.isValidEd25519PublicKey(source)
        || typeof envelope !== 'string' || !envelope || envelope.length > 16384) return unresolved();
      const stopped = new Promise<ReturnType<typeof unresolved>>(resolve => {
        const stop = () => { closed = true; resolve(unresolved()); };
        signal.addEventListener('abort', stop, { once: true });
        detach = () => signal.removeEventListener('abort', stop);
        timer = setTimeout(stop, 15000);
      });
      const work = async () => {
        const ownerId = await verifyOwner(token); current();
        if (!ownerId) return unresolved();
        const result = await rpc('read_wallet_challenge', { p_owner: ownerId, p_id: challengeId, p_source: source });
        current();
        if (result.error !== null || !Array.isArray(result.data) || result.data.length !== 1) return unresolved();
        const row = result.data[0];
        if (!row || row.id !== challengeId || row.owner_id !== ownerId || row.source !== source
          || row.consumed_at !== null || !['network', 'hash', 'issued_at', 'expires_at'].every(k => typeof row[k] === 'string')) return unresolved();
        // Snapshot private record before any network await; never consume mutable returned fields.
        const challenge = { owner_id: ownerId, source, network: row.network as string, hash: row.hash as string,
          issued_at: row.issued_at as string, expires_at: row.expires_at as string, consumed_at: null };
        const account = await lookup(source); current();
        // Recheck the same authenticated owner before crossing the write boundary.
        if (await verifyOwner(token) !== ownerId) return unresolved();
        current();
        if (!verifyWalletOwnershipProof(envelope, { ownerId, challenge, account, nowMs: nowMs(),
          serverKey, homeDomain, webAuthDomain })) return unresolved();
        current();
        const consumed = await rpc('consume_wallet_challenge', {
          p_owner: ownerId, p_id: challengeId, p_source: source, p_hash: challenge.hash,
        });
        current();
        if (consumed.error !== null || consumed.data !== true) return unresolved();
        return { status: 'provisioned' as const, source };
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
