import type { AttemptRpc } from './payment-attempt-repository.ts';
import type { RecoveryHandlerDependencies } from './payment-recovery-handler.ts';
import type { ProviderContext } from './customer-provisioning.ts';

export interface VerifiedAuthClient {
  auth: { getUser(token: string): Promise<unknown> };
}
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid identity response');
  return value as Record<string, unknown>;
}

/** Reusable server-side owner verification; no provider context or mapping lookup.
 * The client must be configured for the intended Supabase project by the server.
 */
export function createVerifiedOwnerVerifier(client: VerifiedAuthClient): RecoveryHandlerDependencies['authenticate'] {
  return async (token) => {
      if (typeof token !== 'string' || !token || /\s/.test(token) || token.length > 16384) return null;
      try {
        // Explicit bearer verification, never getSession() or local JWT decoding.
        const result = record(await client.auth.getUser(token));
        if (result.error !== null) {
          const error = record(result.error);
          if (error.status === 401 || error.status === 403) return null;
          throw new Error('Auth service failure');
        }
        const data = record(result.data);
        if (data.user === null) return null;
        const user = record(data.user);
        if (typeof user.id !== 'string' || !uuid.test(user.id)) throw new Error('Invalid verified user');
        return user.id;
      } catch { throw new Error('Authentication unavailable'); }
  };
}

/** Clients must be server-configured for the intended Supabase project and candidate schema. */
export function createPaymentIdentityAdapter(client: VerifiedAuthClient, rpc: AttemptRpc, context: ProviderContext):
Pick<RecoveryHandlerDependencies, 'authenticate' | 'resolveCustomer'> {
  if (!context || !/^acct_[a-zA-Z0-9]+$/.test(context.accountId) || typeof context.livemode !== 'boolean') {
    throw new Error('Invalid provider context');
  }
  const expectedContext = { ...context };
  return {
    authenticate: createVerifiedOwnerVerifier(client),
    async resolveCustomer(ownerId) {
      if (typeof ownerId !== 'string' || !uuid.test(ownerId)) throw new Error('Invalid customer mapping request');
      try {
        const result = await rpc('resolve_customer', { p_owner: ownerId });
        if (!result || result.error !== null || !Array.isArray(result.data)) throw new Error('Mapping failure');
        if (result.data.length === 0) return null;
        if (result.data.length !== 1) throw new Error('Ambiguous mapping');
        const row = record(result.data[0]);
        if (row.owner_id !== ownerId || typeof row.customer_id !== 'string' || !/^cus_[a-zA-Z0-9]+$/.test(row.customer_id)
          || row.provider_account_id !== expectedContext.accountId || row.livemode !== expectedContext.livemode) {
          throw new Error('Mapping mismatch');
        }
        return row.customer_id;
      } catch { throw new Error('Customer mapping unavailable'); }
    },
  };
}
