import { Networks, StrKey, WebAuth } from '@stellar/stellar-sdk';

type Challenge = { owner_id: string; source: string; network: string; hash: string;
  issued_at: string; expires_at: string; consumed_at: string | null };
type Account = { account_id: string; thresholds: { low_threshold: number; med_threshold: number };
  signers: { key: string; type: string; weight: number }[] };
type Context = { ownerId: string; challenge: Challenge; account: Account; nowMs: number;
  serverKey: string; homeDomain: string; webAuthDomain: string };

/** Server-side pure verification only. All context must come from verified auth,
 * private challenge storage, fixed testnet account lookup and server configuration.
 * Does not consume the challenge or authorize payment signing. Never submit this XDR.
 */
export function verifyWalletOwnershipProof(envelope: string, context: Context): boolean {
  try {
    const { ownerId, challenge: c, account, nowMs, serverKey, homeDomain, webAuthDomain } = context;
    const issued = Date.parse(c.issued_at), expires = Date.parse(c.expires_at);
    if (typeof envelope !== 'string' || !envelope || envelope.length > 16384
      || !ownerId || c.owner_id !== ownerId || c.consumed_at !== null
      || c.network !== Networks.TESTNET || !/^[a-f0-9]{64}$/.test(c.hash)
      || !StrKey.isValidEd25519PublicKey(c.source) || !StrKey.isValidEd25519PublicKey(serverKey)
      || c.source === serverKey || !homeDomain || !webAuthDomain
      || !Number.isSafeInteger(nowMs) || !Number.isFinite(issued) || !Number.isFinite(expires)
      || issued > nowMs || expires <= nowMs || expires <= issued || expires - issued > 180000
      || account.account_id !== c.source || account.signers.length !== 1) return false;
    const signer = account.signers[0];
    const { low_threshold: low, med_threshold: medium } = account.thresholds;
    if (![low, medium, signer.weight].every(n => Number.isInteger(n) && n >= 0 && n <= 255)
      || signer.type !== 'ed25519_public_key' || signer.key !== c.source
      || signer.weight < Math.max(1, low, medium)) return false;
    const { tx, clientAccountID, memo } = WebAuth.readChallengeTx(
      envelope, serverKey, Networks.TESTNET, homeDomain, webAuthDomain,
    );
    const min = Number(tx.timeBounds?.minTime), max = Number(tx.timeBounds?.maxTime);
    const domain = tx.operations[1];
    if (clientAccountID !== c.source || memo !== null || Array.from(tx.hash(), byte => byte.toString(16).padStart(2, '0')).join('') !== c.hash
      || tx.operations.length !== 2 || domain.type !== 'manageData' || domain.name !== 'web_auth_domain'
      || domain.source !== serverKey || !Number.isSafeInteger(min) || !Number.isSafeInteger(max)
      || min < 0 || max <= min || max - min > 180 || nowMs < min * 1000
      || expires !== max * 1000 || tx.signatures.length !== 2) return false;
    const signers = WebAuth.verifyChallengeTxThreshold(envelope, serverKey, Networks.TESTNET,
      Math.max(1, low, medium), [{ key: signer.key, weight: signer.weight, type: 'ed25519_public_key' }], homeDomain, webAuthDomain);
    return signers.length === 1 && signers[0] === c.source;
  } catch { return false; }
}
