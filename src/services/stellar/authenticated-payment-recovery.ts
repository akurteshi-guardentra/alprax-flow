import { requestAuthenticatedPayment } from './authenticated-payment-transport';

type Expected = { hash: string; attemptId?: string };
type Configuration = Parameters<typeof requestAuthenticatedPayment>[3];
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const unresolved = () => ({ status: 'unresolved' as const });

/** Recover the retained payment identity, including when its server ID was lost.
 * Requires a known hash. Does not clear a hold, authorize signing or resubmit.
 * Trusted server endpoint supplies persisted ledger evidence; this client check
 * binds that reply to the request, not independent proof of ledger provenance.
 */
export async function recoverAuthenticatedPayment(
  ownerId: string, source: string, expected: Expected, signal: AbortSignal, config: Configuration,
) {
  try {
    const { hash, attemptId } = expected;
    const assertSelectedAccount = config.assertSelectedAccount;
    const check = () => { if (signal.aborted) throw new Error('Unavailable'); assertSelectedAccount(); };
    check();
    if (typeof hash !== 'string' || !/^[a-f0-9]{64}$/.test(hash)
      || (attemptId !== undefined && (typeof attemptId !== 'string' || !uuid.test(attemptId)))) return unresolved();
    const response = await requestAuthenticatedPayment(ownerId, attemptId === undefined
      ? { kind: 'recover', source, hash } : { kind: 'recover', source, attemptId }, signal, config);
    check();
    if (!response || typeof response !== 'object' || Array.isArray(response)) return unresolved();
    const value = response as Record<string, unknown>;
    const status = value.status, returnedId = value.attemptId, returnedHash = value.hash, ledger = value.ledger;
    if (status === 'absent' && attemptId === undefined && returnedHash === hash) {
      // open: a different payment still blocks this wallet. Unknown counts as open.
      return Object.freeze({ status: 'absent' as const, hash, open: value.open !== false });
    }
    if ((status !== 'confirmed' && status !== 'failed' && status !== 'expired') || returnedHash !== hash
      || typeof returnedId !== 'string' || !uuid.test(returnedId)
      || (attemptId !== undefined && returnedId !== attemptId)
      || typeof ledger !== 'number' || !Number.isSafeInteger(ledger) || ledger <= 0) return unresolved();
    check();
    return Object.freeze({ status, attemptId: returnedId, hash, ledger });
  } catch { return unresolved(); }
}
