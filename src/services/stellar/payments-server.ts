import { Keypair } from '@stellar/stellar-sdk';
import type { VerifiedAuthClient } from '../../../supabase/functions/_shared/payment-identity-adapter.ts';
import { secondStepMissing } from '../../../supabase/functions/_shared/second-step.ts';
import type { AttemptRpc } from '../../../supabase/functions/_shared/payment-attempt-repository.ts';
import { createWalletChallengeIssuer } from './ownership-issuance';
import { createWalletOwnershipRuntime } from './ownership-runtime';
import { createWalletOwnershipHandler } from './ownership-handler';
import { createStellarReservationRuntime } from './reservation-runtime';
import { createStellarReservationHandler } from './reservation-handler';
import { createStellarRecoveryRuntime } from './recovery-runtime';
import { createStellarRecoveryHandler } from './recovery-handler';
import { createEuroRoutes } from './euro-server';
import { createTreasury } from './treasury';
import { createTestCollector, type BillCollector } from './bill-collector';

type Configuration = {
  auth: VerifiedAuthClient;
  /** Calls the stellar_* database functions with the service role. */
  rpc: AttemptRpc;
  /** Secret key that signs ownership challenges. It holds no funds. */
  authSecret: string;
  /** Secret key of Alprax's testnet account: issues test euros and pays the fees. */
  treasurySecret: string;
  homeDomain: string;
  webAuthDomain: string;
  allowedOrigins: string[];
  /** The company that passes bill money on. Made-up bills until there is an agreement with a real one. */
  collector?: BillCollector;
  fetcher?: typeof fetch;
};

/** An account with an authenticator app counts as signed in only after its code. */
function requireSecondStep(client: VerifiedAuthClient): VerifiedAuthClient {
  return { auth: { getUser: async token => {
    const result = await client.auth.getUser(token) as { data?: { user?: Parameters<typeof secondStepMissing>[1] | null } } | null;
    const user = result?.data?.user;
    return user && secondStepMissing(token, user) ? { data: { user: null }, error: null } : result;
  } } };
}

/** HTTP routes of the stellar-payments Edge Function. Testnet only. */
export function createStellarPaymentsServer(config: Configuration) {
  const { rpc, homeDomain, webAuthDomain, fetcher } = config;
  const auth = requireSecondStep(config.auth);
  const signer = Keypair.fromSecret(config.authSecret);
  const recover = createStellarRecoveryRuntime({ auth, readRpc: rpc, confirmRpc: rpc, fetcher });
  // For bills that are finished without the person. The database names the owner, and
  // whose account it is gets checked as always.
  const recoverFor = (owner: string) => createStellarRecoveryRuntime({ readRpc: rpc, confirmRpc: rpc, fetcher,
    auth: { auth: { getUser: async () => ({ data: { user: { id: owner } }, error: null }) } } });
  const nowSeconds = () => Math.floor(Date.now() / 1000);
  const routes: Record<string, (request: Request) => Promise<Response>> = {
    '/ownership/challenge': createWalletOwnershipHandler({ mode: 'issue',
      run: createWalletChallengeIssuer({ auth, rpc, signer, homeDomain, webAuthDomain }) }),
    '/ownership/complete': createWalletOwnershipHandler({ mode: 'complete',
      run: createWalletOwnershipRuntime({ auth, rpc, serverKey: signer.publicKey(), homeDomain, webAuthDomain, nowMs: Date.now, fetcher }) }),
    '/reserve': createStellarReservationHandler(createStellarReservationRuntime({ auth, rpc, nowSeconds })),
    '/recover': createStellarRecoveryHandler(recover),
    ...createEuroRoutes({ auth, rpc, recover, recoverFor, nowSeconds, treasury: createTreasury(config.treasurySecret, fetcher),
      collector: config.collector ?? createTestCollector() }),
  };
  return async (request: Request): Promise<Response> => {
    const origin = request.headers.get('Origin');
    const allowed = origin !== null && config.allowedOrigins.includes(origin);
    const path = new URL(request.url).pathname.replace(/^(\/functions\/v1)?\/stellar-payments/, '');
    const route = new Map(Object.entries(routes)).get(path);
    const response = origin !== null && !allowed ? new Response(null, { status: 403 })
      : !route ? new Response(null, { status: 404 })
      : request.method === 'OPTIONS' ? new Response(null, { status: 204 })
      : await route(request);
    response.headers.set('Vary', 'Origin');
    if (allowed) {
      response.headers.set('Access-Control-Allow-Origin', origin);
      response.headers.set('Access-Control-Allow-Methods', 'POST');
      response.headers.set('Access-Control-Allow-Headers', 'authorization, content-type');
    }
    return response;
  };
}
