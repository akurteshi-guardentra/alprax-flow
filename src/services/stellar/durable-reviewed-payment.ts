import { createReviewedPayment } from './reviewed-payment';
import { createDurablePaymentCheckpoint } from './durable-checkpoint';
import { sendDurableAuthenticatedTestnetPayment } from './authenticated-wallet';
import { requestAuthenticatedPayment } from './authenticated-payment-transport';
import { recoverAuthenticatedPayment } from './authenticated-payment-recovery';
import type { createPaymentTransport } from './payment-transport';

type Input = Parameters<typeof sendDurableAuthenticatedTestnetPayment>[0];
type Wallet = Omit<Parameters<typeof sendDurableAuthenticatedTestnetPayment>[1], 'durableCheckpoint'>;

/** Explicit testnet controller candidate. UI must display request unchanged and
 * invalidate its review guard on edits/unmount. Trusted transport is configured
 * by the application. No default endpoint, hold removal or automatic retry.
 * A submission receipt alone is never displayed as persisted confirmation.
 */
export function createDurableReviewedPayment(input: Input, options: {
  wallet: Wallet;
  transport: ReturnType<typeof createPaymentTransport>;
  signal: AbortSignal;
  assertCurrentReview: () => void;
}) {
  const { signal, transport, assertCurrentReview } = options;
  const { client, decrypt, storage, locks, assertSelectedAccount } = options.wallet;
  const guard = () => {
    if (signal.aborted) throw new Error('Payment operation cancelled; check payment status');
    assertCurrentReview(); assertSelectedAccount();
  };
  const config = { auth: client.auth, transport, assertSelectedAccount: guard };
  return createReviewedPayment(input, guard, async request => {
    // The supported durable intent has no memo; reject before any wallet/key work.
    if (request.memo) throw new Error('Payment memo is not supported by this flow');
    let reserved: Readonly<{ attemptId: string; hash: string }> | undefined;
    const checkpoint = createDurablePaymentCheckpoint(request, {
      assertCurrent: guard, nowSeconds: () => Math.floor(Date.now() / 1000),
      onReserved: receipt => { reserved = receipt; },
      reserve: (envelope, review) => requestAuthenticatedPayment(request.ownerId,
        { kind: 'reserve', envelope, review }, signal, config),
    });
    const result = await sendDurableAuthenticatedTestnetPayment(request, {
      client, decrypt, storage, locks, assertSelectedAccount: guard, durableCheckpoint: checkpoint,
      durableReceipt: () => reserved,
    });
    guard();
    const hash = result.kind === 'submission' ? result.result.hash : result.attempt?.hash;
    if (!hash) return { status: 'unresolved' as const };
    // Works after uncertain reservation/submit and when an earlier hold is found.
    // Recover by source when the durable attempt ID did not reach this client.
    const attemptId = result.receipt?.hash === hash ? result.receipt.attemptId : undefined;
    const confirmation = await recoverAuthenticatedPayment(request.ownerId, request.source, { hash, attemptId }, signal, config);
    guard();
    return confirmation;
  });
}
