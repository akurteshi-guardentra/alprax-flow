export interface ProviderContext { accountId: string; livemode: boolean }
export interface CustomerProvisioningDependencies {
  // Both reads must use the same server-configured account context; no per-request overrides.
  currentAccount(): Promise<unknown>;
  retrieveCustomer(id: string): Promise<unknown>;
  register(input: { ownerId: string; customerId: string } & ProviderContext): Promise<string>;
}
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid provider evidence');
  return value as Record<string, unknown>;
}
/** Operator-only candidate; never expose this function as a browser-controlled registration route. */
export async function verifyAndRegisterCustomer(ownerId: string, customerId: string,
  context: ProviderContext, deps: CustomerProvisioningDependencies) {
  if (!uuid.test(ownerId) || !/^cus_[a-zA-Z0-9]+$/.test(customerId)
    || !/^acct_[a-zA-Z0-9]+$/.test(context.accountId) || typeof context.livemode !== 'boolean') {
    throw new Error('Invalid provisioning request');
  }
  const expected = { ownerId, customerId, accountId: context.accountId, livemode: context.livemode };
  try {
    const account = object(await deps.currentAccount());
    if (account.id !== expected.accountId) throw new Error('Account mismatch');
    const customer = object(await deps.retrieveCustomer(customerId));
    const metadata = object(customer.metadata);
    if (customer.id !== customerId || customer.object !== 'customer'
      || (customer.deleted !== undefined && customer.deleted !== false)
      || customer.livemode !== expected.livemode || metadata.alprax_owner_id !== ownerId
      || metadata.alprax_provisioning_version !== '1') throw new Error('Customer evidence mismatch');
    const registered = await deps.register({ ...expected });
    if (registered !== customerId) throw new Error('Registration mismatch');
    return { ...expected };
  } catch { throw new Error('Customer provisioning requires reconciliation'); }
}
