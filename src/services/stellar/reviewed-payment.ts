import type { sendAuthenticatedTestnetPayment } from './authenticated-wallet';

type PaymentRequest = Parameters<typeof sendAuthenticatedTestnetPayment>[0];

/** Candidate UI handoff, not authorization by itself. The caller must display
 * these exact details and invalidate assertCurrentReview on edits, owner/source
 * changes and unmount. The submit adapter must carry that assertion through the
 * authenticated signing service's assertSelectedAccount dependency.
 * No retry: even an ambiguous failure consumes this review; use recovery.
 */
export function createReviewedPayment<Result>(
  input: PaymentRequest,
  assertCurrentReview: () => void,
  submit: (request: Readonly<PaymentRequest>, assertCurrentReview: () => void) => Promise<Result>,
) {
  const request = Object.freeze({ ownerId: input.ownerId, source: input.source,
    destination: input.destination, amount: input.amount,
    maxFeeStroops: input.maxFeeStroops, memo: input.memo });
  let consumed = false;
  return Object.freeze({
    request,
    async confirm(): Promise<Result> {
      if (consumed) throw new Error('Payment review already used; check payment status');
      consumed = true;
      assertCurrentReview();
      return submit(request, assertCurrentReview);
    },
  });
}
