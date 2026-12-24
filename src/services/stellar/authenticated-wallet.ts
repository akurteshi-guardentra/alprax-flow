import { Keypair, StrKey } from '@stellar/stellar-sdk';
import { supabase } from '@/integrations/supabase/client';
import { decryptStellarSecret } from '@/lib/security/encryption';
import { captureWalletSession } from './wallet-session';
import { createStellarAttemptJournal, type StellarAttempt } from './attempt-journal';
import { EnhancedStellarTransaction } from './enhanced-transaction';

type Request = { ownerId: string; source: string; destination: string; amount: string; maxFeeStroops: string; memo?: string };
type Dependencies = {
  client: typeof supabase;
  decrypt: typeof decryptStellarSecret;
  storage: Storage;
  locks: LockManager;
  /** UI generation check: invalidates on selected-wallet change or unmount. */
  assertSelectedAccount: () => void;
  /** Trusted durable checkpoint for the reviewed operation; never caller JSON. */
  durableCheckpoint?: (attempt: StellarAttempt, envelope: string) => Promise<() => void>;
  /** Receipt from the trusted checkpoint, persisted before signing. */
  durableReceipt?: () => Readonly<{ hash: string; attemptId: string }> | undefined;
};

async function reconcileSavedAttempt(
  sender: EnhancedStellarTransaction,
  journal: ReturnType<typeof createStellarAttemptJournal>,
  attempt: StellarAttempt,
  assertCurrentOwner: () => void,
) {
  const confirmation = await sender.reconcileTransaction(attempt.hash, attempt);
  assertCurrentOwner();
  const current = await journal.read();
  assertCurrentOwner();
  // A lookup may outlive the reservation it describes. Never publish that
  // observation against a removed or changed saved payment.
  if (!current || current.hash !== attempt.hash || current.source !== attempt.source
    || current.destination !== attempt.destination || current.amount !== attempt.amount
    || current.network !== attempt.network) throw new Error('Saved payment changed during recovery');
  return confirmation;
}

/** Read-only recovery: never retrieves ciphertext, decrypts, signs or submits. */
export async function readAuthenticatedTestnetRecovery(
  ownerId: string, source: string, deps: Omit<Dependencies, 'decrypt'>,
) {
  if (!StrKey.isValidEd25519PublicKey(source)) throw new Error('Invalid wallet address');
  const scope = await captureWalletSession(deps.client.auth, ownerId);
  const assertCurrentOwner = () => { scope.assertCurrentOwner(); deps.assertSelectedAccount(); };
  const assertOwner = async () => { await scope.assertOwner(); assertCurrentOwner(); };
  try {
    await assertOwner();
    const { data: wallet, error } = await deps.client.from('stellar_accounts')
      .select('user_id, public_key').eq('user_id', ownerId).eq('public_key', source).single();
    await assertOwner();
    if (error || !wallet || wallet.user_id !== ownerId || wallet.public_key !== source) {
      throw new Error('Owned wallet unavailable');
    }
    const journal = createStellarAttemptJournal(ownerId, source, {
      storage: deps.storage, locks: deps.locks, assertOwner, assertCurrentOwner,
    });
    const attempt = await journal.read();
    assertCurrentOwner();
    if (!attempt) return null;
    const confirmation = await reconcileSavedAttempt(new EnhancedStellarTransaction(), journal, attempt, assertCurrentOwner);
    assertCurrentOwner();
    return { attempt, confirmation };
  } finally { scope.close(); }
}

/** Testnet composition only. The UI must keep its own generation guard when
 * publishing results. Existing unresolved attempts are observed, never resent.
 */
export async function sendAuthenticatedTestnetPayment(input: Request, deps: Dependencies) {
  const request = { ...input };
  const durableCheckpoint = deps.durableCheckpoint;
  const durableReceipt = deps.durableReceipt;
  if (!StrKey.isValidEd25519PublicKey(request.source)
    || !StrKey.isValidEd25519PublicKey(request.destination)) throw new Error('Invalid wallet address');
  const scope = await captureWalletSession(deps.client.auth, request.ownerId);
  const assertCurrentOwner = () => { scope.assertCurrentOwner(); deps.assertSelectedAccount(); };
  const assertOwner = async () => { await scope.assertOwner(); assertCurrentOwner(); };
  try {
    await assertOwner();
    const { data: wallet, error } = await deps.client.from('stellar_accounts')
      .select('user_id, public_key, encrypted_secret').eq('user_id', request.ownerId)
      .eq('public_key', request.source).single();
    await assertOwner();
    if (error || !wallet || wallet.user_id !== request.ownerId || wallet.public_key !== request.source) {
      throw new Error('Owned wallet unavailable');
    }
    const journal = createStellarAttemptJournal(request.ownerId, request.source, {
      storage: deps.storage, locks: deps.locks, assertOwner, assertCurrentOwner,
    });
    const sender = new EnhancedStellarTransaction(async (attempt, envelope) => {
      const localGuard = await journal.reserve(attempt);
      localGuard();
      if (!durableCheckpoint) return localGuard; // Legacy local-only test composition.
      const durableGuard = await durableCheckpoint(attempt, envelope);
      if (durableReceipt) {
        const receipt = durableReceipt();
        if (!receipt || receipt.hash !== attempt.hash) throw new Error('Durable receipt unavailable');
        await journal.retainReceipt(receipt);
      }
      await assertOwner();
      const guard = () => { assertCurrentOwner(); localGuard(); durableGuard(); };
      guard();
      return guard;
    });
    const existing = await journal.read();
    assertCurrentOwner();
    if (existing) {
      const confirmation = await reconcileSavedAttempt(sender, journal, existing, assertCurrentOwner);
      assertCurrentOwner();
      const receipt = durableReceipt ? await journal.readReceipt() : null;
      assertCurrentOwner();
      return { kind: 'recovery' as const, attempt: existing, confirmation, receipt };
    }
    if (typeof wallet.encrypted_secret !== 'string' || !wallet.encrypted_secret) throw new Error('Wallet signing unavailable');
    let secret = await deps.decrypt(wallet.encrypted_secret, request.ownerId);
    let signer: Keypair;
    try {
      assertCurrentOwner();
      signer = Keypair.fromSecret(secret);
      if (signer.publicKey() !== request.source) throw new Error('Wallet signing unavailable');
    } finally { secret = ''; } // Drop reference; JavaScript cannot guarantee memory erasure.
    const result = await sender.executeTransaction(signer, {
      source: request.source, destination: request.destination, amount: request.amount, memo: request.memo,
      maxFeeStroops: request.maxFeeStroops,
    });
    assertCurrentOwner();
    // A competing caller may have reserved a different hash. Recover the saved identity.
    if (result.reconciliationRequired && !result.hash) {
      const attempt = await journal.read();
      assertCurrentOwner();
      const receipt = durableReceipt ? await journal.readReceipt() : null;
      assertCurrentOwner();
      return { kind: 'recovery-required' as const, attempt, receipt };
    }
    const receipt = durableReceipt ? await journal.readReceipt() : null;
    assertCurrentOwner();
    return { kind: 'submission' as const, result, receipt };
  } finally { scope.close(); }
}

/** Durable path requires a trusted reservation checkpoint. The local journal is
 * retained even if its server response is lost; no retry or hold removal here.
 * Endpoint authentication and server recovery remain the controller's concern.
 */
export async function sendDurableAuthenticatedTestnetPayment(
  input: Request, deps: Dependencies & { durableCheckpoint: NonNullable<Dependencies['durableCheckpoint']> },
) {
  if (typeof deps?.durableCheckpoint !== 'function') throw new Error('Durable payment reservation unavailable');
  return sendAuthenticatedTestnetPayment(input, deps);
}

/** Explicit browser dependencies; no work or key retrieval happens on import. */
export const browserWalletDependencies = (assertSelectedAccount: () => void): Dependencies => ({
  client: supabase, decrypt: decryptStellarSecret, storage: window.localStorage,
  locks: navigator.locks, assertSelectedAccount,
});
