import { Keypair, Networks, StrKey, WebAuth } from '@stellar/stellar-sdk';

type Expected = { source: string; serverKey: string; homeDomain: string; webAuthDomain: string };

/** Explicit local challenge signing only, never submission or a payment signer.
 * Server key/domains must be pinned trusted application configuration, NOT copied
 * from an unverified API response. Caller owns authenticated session/key retrieval.
 * assertCurrent must reject logout, account/review change or unmount.
 */
export function signWalletOwnershipChallenge(
  envelope: string, expected: Expected, signer: Keypair, assertCurrent: () => void,
) {
  try {
    const { source, serverKey, homeDomain, webAuthDomain } = expected;
    assertCurrent();
    if (typeof envelope !== 'string' || !envelope || envelope.length > 16384
      || !StrKey.isValidEd25519PublicKey(source) || !StrKey.isValidEd25519PublicKey(serverKey)
      || source === serverKey || !homeDomain || !webAuthDomain
      || !signer.canSign() || signer.publicKey() !== source) throw new Error('Unavailable');
    const { tx, clientAccountID, memo } = WebAuth.readChallengeTx(
      envelope, serverKey, Networks.TESTNET, homeDomain, webAuthDomain,
    );
    const min = Number(tx.timeBounds?.minTime), max = Number(tx.timeBounds?.maxTime);
    const domain = tx.operations[1];
    const now = Date.now();
    if (clientAccountID !== source || memo !== null || tx.signatures.length !== 1
      || tx.operations.length !== 2 || domain.type !== 'manageData' || domain.name !== 'web_auth_domain'
      || domain.source !== serverKey || !Number.isSafeInteger(min) || !Number.isSafeInteger(max)
      || min < 0 || max <= min || max - min > 180 || now < min * 1000 || now >= max * 1000) {
      throw new Error('Unavailable');
    }
    assertCurrent();
    tx.sign(signer);
    assertCurrent();
    return tx.toXDR();
  } catch { throw new Error('Wallet ownership signing unavailable'); }
}
