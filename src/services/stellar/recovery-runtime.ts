import { createStellarIdentityVerifier } from '../../../supabase/functions/_shared/stellar-identity-adapter.ts';
import type { VerifiedAuthClient } from '../../../supabase/functions/_shared/payment-identity-adapter.ts';
import type { AttemptRpc } from '../../../supabase/functions/_shared/payment-attempt-repository.ts';
import { recoverDurableTestnetPayment, recoverDurableTestnetPaymentByHash, recoverPendingDurableTestnetPayment } from './durable-recovery';
import { createTestnetLedgerLookup } from './testnet-ledger-lookup';
import { createTestnetExpiryLookup } from './testnet-expiry-lookup';

type Configuration = {
  auth: VerifiedAuthClient;
  /** Server-owned private-schema reader/reservation role. */
  readRpc: AttemptRpc;
  /** Server-owned dedicated confirmer role, never a browser credential. */
  confirmRpc: AttemptRpc;
  /** Trusted native fetch in runtime; injectable only for offline verification. */
  fetcher?: typeof fetch;
};
type Request = { token: string; source: string; attemptId?: string; hash?: string; signal: AbortSignal };
const unresolved = () => ({ status: 'unresolved' as const });

/** Server composition candidate, not an HTTP endpoint or browser capability.
 * Project/schema/role configuration and trusted wallet provisioning remain gates.
 * Caller cannot supply owner, ledger evidence, network, RPC name or database role.
 */
export function createStellarRecoveryRuntime(config: Configuration) {
  const readRpc = config.readRpc, confirmRpc = config.confirmRpc;
  const verify = createStellarIdentityVerifier(config.auth, readRpc);
  const lookupTestnet = createTestnetLedgerLookup(config.fetcher);
  const lookupExpiry = createTestnetExpiryLookup(config.fetcher);
  return async (request: Request) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let detach: (() => void) | undefined;
    let closed = false;
    try {
      const { token, source, attemptId, hash, signal } = request;
      const assertCurrent = () => {
        if (closed || signal.aborted) throw new Error('Recovery request unavailable');
      };
      assertCurrent();
      const stopped = new Promise<ReturnType<typeof unresolved>>(resolve => {
        const stop = () => { closed = true; resolve(unresolved()); };
        signal.addEventListener('abort', stop, { once: true });
        detach = () => signal.removeEventListener('abort', stop);
        timer = setTimeout(stop, 15000);
      });
      const dependencies = {
        authenticate: () => verify(token, source, assertCurrent),
        read: readRpc, confirm: confirmRpc, lookupTestnet, lookupExpiry,
      };
      const operation = attemptId !== undefined ? recoverDurableTestnetPayment(attemptId, dependencies)
        : hash !== undefined ? recoverDurableTestnetPaymentByHash(hash, dependencies)
        : recoverPendingDurableTestnetPayment(dependencies);
      return await Promise.race([operation, stopped]);
    } catch { return unresolved(); }
    finally {
      closed = true;
      if (timer !== undefined) clearTimeout(timer);
      detach?.();
    }
  };
}
