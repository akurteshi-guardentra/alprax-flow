import { createStellarIdentityVerifier } from '../../../supabase/functions/_shared/stellar-identity-adapter.ts';
import type { VerifiedAuthClient } from '../../../supabase/functions/_shared/payment-identity-adapter.ts';
import type { AttemptRpc } from '../../../supabase/functions/_shared/payment-attempt-repository.ts';
import { reserveDurableTestnetPayment } from './durable-reservation';

type Input = Parameters<typeof reserveDurableTestnetPayment>[0];
type Configuration = { auth: VerifiedAuthClient; rpc: AttemptRpc; nowSeconds: () => number };
const recovery = () => ({ kind: 'recovery-required' as const });

/** Server-only composition. Requires privately provisioned ownership mapping.
 * A response is persistence evidence, not a reusable authorization to sign.
 */
export function createStellarReservationRuntime(config: Configuration) {
  const rpc = config.rpc, nowSeconds = config.nowSeconds;
  const verify = createStellarIdentityVerifier(config.auth, rpc);
  return async (request: Input & { token: string; signal: AbortSignal }) => {
    let closed = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let detach: (() => void) | undefined;
    try {
      const { token, envelope, signal } = request;
      const review = { source: request.review.source, destination: request.review.destination,
        amount: request.review.amount, maxFeeStroops: request.review.maxFeeStroops };
      const assertCurrent = () => {
        if (closed || signal.aborted) throw new Error('Reservation unavailable');
      };
      assertCurrent();
      const stopped = new Promise<ReturnType<typeof recovery>>(resolve => {
        const stop = () => { closed = true; resolve(recovery()); };
        signal.addEventListener('abort', stop, { once: true });
        detach = () => signal.removeEventListener('abort', stop);
        timer = setTimeout(stop, 15000);
      });
      return await Promise.race([
        reserveDurableTestnetPayment({ envelope, review }, {
          authenticate: () => verify(token, review.source, assertCurrent), rpc, nowSeconds,
        }), stopped,
      ]);
    } catch { return recovery(); }
    finally {
      closed = true;
      if (timer !== undefined) clearTimeout(timer);
      detach?.();
    }
  };
}
