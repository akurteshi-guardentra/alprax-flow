import type { supabase } from '@/integrations/supabase/client';
import { captureWalletSession } from './wallet-session';
import { createStellarAttemptJournal } from './attempt-journal';
import { recoverAuthenticatedPayment } from './authenticated-payment-recovery';
import type { createPaymentTransport } from './payment-transport';

type Options = {
  client: Pick<typeof supabase, 'auth'>;
  storage: Storage;
  locks: LockManager;
  transport: ReturnType<typeof createPaymentTransport>;
  /** UI check: throws after a wallet change or unmount. */
  assertSelectedAccount: () => void;
};

/** Ask the server for the outcome of the payment saved in this browser, and
 * release it once the outcome is final. Never signs or submits. Returns null
 * when nothing is saved.
 */
export async function settleSavedPayment(ownerId: string, source: string, options: Options, signal: AbortSignal) {
  const { client, storage, locks, transport } = options;
  const scope = await captureWalletSession(client.auth, ownerId, signal);
  const assertCurrentOwner = () => {
    if (signal.aborted) throw new Error('Payment check cancelled');
    scope.assertCurrentOwner(); options.assertSelectedAccount();
  };
  const assertOwner = async () => { await scope.assertOwner(); assertCurrentOwner(); };
  try {
    const journal = createStellarAttemptJournal(ownerId, source, { storage, locks, assertOwner, assertCurrentOwner });
    const attempt = await journal.read();
    if (!attempt) return null;
    const receipt = await journal.readReceipt();
    const confirmation = await recoverAuthenticatedPayment(ownerId, source,
      { hash: attempt.hash, attemptId: receipt?.attemptId }, signal,
      { auth: client.auth, transport, assertSelectedAccount: assertCurrentOwner });
    assertCurrentOwner();
    if (confirmation.status !== 'unresolved') await journal.release(attempt.hash);
    return { attempt, confirmation };
  } finally { scope.close(); }
}
