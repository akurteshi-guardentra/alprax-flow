import { Keypair, Networks, StrKey, WebAuth } from '@stellar/stellar-sdk';
import { createVerifiedOwnerVerifier, type VerifiedAuthClient } from '../../../supabase/functions/_shared/payment-identity-adapter.ts';
import type { AttemptRpc } from '../../../supabase/functions/_shared/payment-attempt-repository.ts';

type Configuration = { auth: VerifiedAuthClient; rpc: AttemptRpc; signer: Keypair; homeDomain: string; webAuthDomain: string };
const unavailable = () => ({ status: 'unavailable' as const });
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Server-only issuance candidate. Signer/configuration are server secrets;
 * only public challenge XDR is returned, after verified private persistence.
 * This sequence-zero challenge is never submitted to any ledger.
 */
export function createWalletChallengeIssuer(config: Configuration) {
  const { rpc, signer, homeDomain, webAuthDomain } = config;
  const verifyOwner = createVerifiedOwnerVerifier(config.auth);
  if (!signer.canSign() || !homeDomain || !webAuthDomain) throw new Error('Challenge configuration unavailable');
  const serverKey = signer.publicKey();
  return async (request: { token: string; source: string; signal: AbortSignal }) => {
    let closed = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let detach: (() => void) | undefined;
    try {
      const { token, source, signal } = request;
      const current = () => { if (closed || signal.aborted) throw new Error('Challenge unavailable'); };
      current();
      if (!StrKey.isValidEd25519PublicKey(source) || source === serverKey) return unavailable();
      const stopped = new Promise<ReturnType<typeof unavailable>>(resolve => {
        const stop = () => { closed = true; resolve(unavailable()); };
        signal.addEventListener('abort', stop, { once: true });
        detach = () => signal.removeEventListener('abort', stop);
        timer = setTimeout(stop, 15000);
      });
      const work = async () => {
        const ownerId = await verifyOwner(token); current();
        if (!ownerId) return unavailable();
        const envelope = WebAuth.buildChallengeTx(signer, source, homeDomain, 180, Networks.TESTNET, webAuthDomain);
        const { tx } = WebAuth.readChallengeTx(envelope, serverKey, Networks.TESTNET, homeDomain, webAuthDomain);
        const hash = Array.from(tx.hash(), byte => byte.toString(16).padStart(2, '0')).join('');
        const expiresMs = Number(tx.timeBounds?.maxTime) * 1000;
        const expiresAt = new Date(expiresMs).toISOString();
        current();
        const result = await rpc('issue_wallet_challenge', {
          p_owner: ownerId, p_source: source, p_hash: hash, p_expires: expiresAt,
        });
        current();
        if (result.error !== null || !Array.isArray(result.data) || result.data.length !== 1) return unavailable();
        const row = result.data[0];
        if (!row || typeof row.id !== 'string' || !uuid.test(row.id) || row.owner_id !== ownerId
          || row.source !== source || row.network !== Networks.TESTNET || row.hash !== hash
          || row.consumed_at !== null || typeof row.expires_at !== 'string' || Date.parse(row.expires_at) !== expiresMs
          || typeof row.issued_at !== 'string' || !Number.isFinite(Date.parse(row.issued_at))
          || Date.parse(row.issued_at) > Date.now() || expiresMs - Date.parse(row.issued_at) > 180000
          || expiresMs <= Date.now()) return unavailable();
        // Snapshot persisted identity before reauthentication can yield.
        const challengeId = row.id;
        if (await verifyOwner(token) !== ownerId) return unavailable();
        current();
        if (expiresMs <= Date.now()) return unavailable();
        return { status: 'issued' as const, challengeId, envelope, expiresAt, serverKey };
      };
      return await Promise.race([work(), stopped]);
    } catch { return unavailable(); }
    finally {
      closed = true;
      if (timer !== undefined) clearTimeout(timer);
      detach?.();
    }
  };
}
