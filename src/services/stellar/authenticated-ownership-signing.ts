import { Keypair, StrKey } from '@stellar/stellar-sdk';
import type { supabase } from '@/integrations/supabase/client';
import type { decryptStellarSecret } from '@/lib/security/encryption';
import { captureWalletSession } from './wallet-session';
import { signWalletOwnershipChallenge } from './sign-ownership-challenge';

type Request = { ownerId: string; envelope: string; source: string };
type Pins = { serverKey: string; homeDomain: string; webAuthDomain: string };
type Dependencies = {
  client: typeof supabase;
  decrypt: typeof decryptStellarSecret;
  assertSelectedAccount: () => void;
};

/** Explicit ownership-proof signing, not payment authorization or submission.
 * Pins come from trusted application configuration, never the challenge response.
 * The legacy wallet row selects ciphertext; only the signed proof establishes control.
 */
export async function signAuthenticatedWalletOwnership(input: Request, pins: Pins, deps: Dependencies) {
  let scope: Awaited<ReturnType<typeof captureWalletSession>> | undefined;
  let secret = '';
  try {
    const { ownerId, envelope, source } = input;
    const expected = { ...pins, source };
    const { client, decrypt, assertSelectedAccount } = deps;
    assertSelectedAccount();
    if (!ownerId || !StrKey.isValidEd25519PublicKey(source)) throw new Error('Unavailable');
    scope = await captureWalletSession(client.auth, ownerId);
    const assertCurrent = () => { scope!.assertCurrentOwner(); assertSelectedAccount(); };
    const assertOwner = async () => { await scope!.assertOwner(); assertCurrent(); };
    await assertOwner();
    const { data: wallet, error } = await client.from('stellar_accounts')
      .select('user_id, public_key, encrypted_secret').eq('user_id', ownerId).eq('public_key', source).single();
    await assertOwner();
    if (error || !wallet || wallet.user_id !== ownerId || wallet.public_key !== source
      || typeof wallet.encrypted_secret !== 'string' || !wallet.encrypted_secret) throw new Error('Unavailable');
    secret = await decrypt(wallet.encrypted_secret, ownerId);
    await assertOwner();
    const signer = Keypair.fromSecret(secret);
    return signWalletOwnershipChallenge(envelope, expected, signer, assertCurrent);
  } catch { throw new Error('Wallet ownership signing unavailable'); }
  finally {
    secret = ''; // Drop reference; JavaScript cannot guarantee memory erasure.
    scope?.close();
  }
}
