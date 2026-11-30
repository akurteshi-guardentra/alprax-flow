import { captureWalletSession } from './wallet-session';
import type { createPaymentTransport } from './payment-transport';

type Transport = ReturnType<typeof createPaymentTransport>;
type Request = Parameters<Transport>[0];
type Configuration = {
  auth: Parameters<typeof captureWalletSession>[0];
  /** Created from trusted application endpoint configuration. */
  transport: Transport;
  assertSelectedAccount: () => void;
};

/** One authenticated request. Does not decrypt/sign or interpret raw server JSON.
 * Failures remain uncertain; neither refresh/retry nor a new payment is implied.
 */
export async function requestAuthenticatedPayment(
  ownerId: string, input: Request, signal: AbortSignal, config: Configuration,
): Promise<unknown> {
  let scope: Awaited<ReturnType<typeof captureWalletSession>> | undefined;
  try {
    const { auth, transport, assertSelectedAccount } = config;
    // Capture only protocol fields before authentication can yield.
    const request: Request = input.kind === 'reserve'
      ? { kind: 'reserve', envelope: input.envelope, review: { source: input.review.source,
        destination: input.review.destination, amount: input.review.amount, maxFeeStroops: input.review.maxFeeStroops } }
      : { kind: 'recover', source: input.source, attemptId: input.attemptId };
    if (input.kind !== 'reserve' && input.kind !== 'recover') throw new Error('Unavailable');
    const check = () => {
      if (signal.aborted) throw new Error('Unavailable');
      assertSelectedAccount();
      scope?.assertCurrentOwner();
    };
    check();
    scope = await captureWalletSession(auth, ownerId);
    check();
    await scope.assertOwner(); check();
    const result = await transport(request, { token: scope.accessToken(), signal, assertCurrent: check });
    await scope.assertOwner(); check();
    return result;
  } catch { throw new Error('Authenticated payment response unavailable; recovery required'); }
  finally { scope?.close(); }
}
