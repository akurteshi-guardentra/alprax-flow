import { createReviewedPayment } from './reviewed-payment';
import { createDurablePaymentCheckpoint } from './durable-checkpoint';
import { sendDurableAuthenticatedTestnetPayment } from './authenticated-wallet';
import { requestAuthenticatedPayment } from './authenticated-payment-transport';
import { settleSavedPayment } from './saved-payment';
import type { createPaymentTransport } from './payment-transport';

type Input = Parameters<typeof sendDurableAuthenticatedTestnetPayment>[0];
type Wallet = Omit<Parameters<typeof sendDurableAuthenticatedTestnetPayment>[1], 'durableCheckpoint'>;

/** Explicit testnet controller candidate. UI must display request unchanged and
 * invalidate its review guard on edits/unmount. Trusted transport is configured
 * by the application. Never resends. The saved attempt is released only once the
 * server has recorded a final outcome.
 */
export function createDurableReviewedPayment(input: Input, options: {
  wallet: Wallet;
  transport: ReturnType<typeof createPaymentTransport>;
  signal: AbortSignal;
  assertCurrentReview: () => void;
  wait?: (ms: number) => Promise<void>;
}) {
  const { signal, transport, assertCurrentReview } = options;
  const wait = options.wait ?? (ms => new Promise<void>(resolve => { setTimeout(resolve, ms); }));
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
    // Ask the server for the outcome, by the saved hash. This also covers a lost
    // reservation or submit reply. A new payment takes a moment to reach Horizon.
    const checks = result.kind === 'submission' && result.result.success ? 8 : 1;
    let outcome: Awaited<ReturnType<typeof settleSavedPayment>> = null;
    for (let check = 1; ; check++) {
      outcome = await settleSavedPayment(request.ownerId, request.source, { client, storage, locks, transport, assertSelectedAccount: guard }, signal);
      guard();
      if (!outcome || outcome.confirmation.status !== 'unresolved' || check === checks) break;
      await wait(1500);
      guard();
    }
    if (!outcome) {
      // Preparation failed before anything was saved, so nothing was signed.
      const notSent = result.kind === 'submission' && !result.result.hash && !result.result.reconciliationRequired;
      return { status: notSent ? 'not-sent' as const : 'unresolved' as const, previous: false };
    }
    // previous: an older payment was still open, so this one was not sent.
    return { ...outcome.confirmation, previous: result.kind !== 'submission' };
  });
}
