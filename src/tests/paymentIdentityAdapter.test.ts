import { beforeEach, expect, it, vi } from 'vitest';
import { createPaymentIdentityAdapter, createVerifiedOwnerVerifier } from '../../supabase/functions/_shared/payment-identity-adapter';
import { createStellarIdentityVerifier } from '../../supabase/functions/_shared/stellar-identity-adapter';
const owner = '11111111-1111-4111-8111-111111111111';
const getUser = vi.fn(), rpc = vi.fn();
const adapter = createPaymentIdentityAdapter({ auth: { getUser } }, rpc, { accountId: 'acct_fixture', livemode: false });
const verifyOwner = createVerifiedOwnerVerifier({ auth: { getUser } });
const verifyWallet = createStellarIdentityVerifier({ auth: { getUser } }, rpc);
const source = 'G' + 'A'.repeat(55), network = 'Test SDF Network ; September 2015';
it('binds a wallet selector to the auth-server owner and private testnet mapping', async () => {
  rpc.mockResolvedValue({ data: [{ owner_id: owner, network, source }], error: null });
  const guard = vi.fn();
  const identity = await verifyWallet('fixture', source, guard);
  expect(identity.ownerId).toBe(owner);
  expect(identity.source).toBe(source);
  expect(identity.assertCurrent).toBe(guard);
  expect(Object.isFrozen(identity)).toBe(true);
  expect(getUser).toHaveBeenCalledExactlyOnceWith('fixture');
  expect(rpc).toHaveBeenCalledExactlyOnceWith('resolve_wallet', { p_owner: owner, p_network: network, p_source: source });
});
it.each([[], [{ owner_id: 'other', network, source }], [{ owner_id: owner, network: 'public', source }],
  [{ owner_id: owner, network, source: 'other' }], [null], [{}, {}]].map(data => ({ data })))('rejects missing or mismatched wallet mapping %#', async ({ data }) => {
  rpc.mockResolvedValue({ data, error: null });
  await expect(verifyWallet('fixture', source, () => {})).rejects.toThrow(/^Wallet identity unavailable$/);
});
it('does not query a wallet for denied credentials or stale auth completion', async () => {
  getUser.mockResolvedValue({ data: { user: null }, error: null });
  await expect(verifyWallet('fixture', source, () => {})).rejects.toThrow('Wallet identity unavailable');
  expect(rpc).not.toHaveBeenCalled();
  getUser.mockResolvedValue({ data: { user: { id: owner } }, error: null });
  let checks = 0;
  await expect(verifyWallet('fixture', source, () => { if (++checks === 2) throw Error('stale'); })).rejects.toThrow('Wallet identity unavailable');
  expect(rpc).not.toHaveBeenCalled();
});
it('discards a mapping completed after request invalidation and sanitizes failures', async () => {
  let current = true;
  rpc.mockImplementation(async () => { current = false; return { data: [{ owner_id: owner, network, source }], error: null }; });
  await expect(verifyWallet('fixture', source, () => { if (!current) throw Error('private'); })).rejects.toThrow(/^Wallet identity unavailable$/);
  rpc.mockRejectedValue(Error('private database details'));
  await expect(verifyWallet('fixture', source, () => {})).rejects.toThrow(/^Wallet identity unavailable$/);
});
beforeEach(() => {
  vi.resetAllMocks();
  getUser.mockResolvedValue({ data: { user: { id: owner } }, error: null });
  rpc.mockResolvedValue({ data: [{ owner_id: owner, customer_id: 'cus_fixture', provider_account_id: 'acct_fixture', livemode: false }], error: null });
});
it('verifies an owner independently without card-provider context or mapping access', async () => {
  expect(await verifyOwner('stellar-token-fixture')).toBe(owner);
  expect(getUser).toHaveBeenCalledExactlyOnceWith('stellar-token-fixture');
  expect(rpc).not.toHaveBeenCalled();
});
it.each([
  { data: { user: { id: owner } }, error: { status: 401 } },
  { data: { user: null }, error: null },
])('standalone verifier never substitutes an owner for denied/absent identity %#', async result => {
  getUser.mockResolvedValue(result);
  expect(await verifyOwner('fixture')).toBeNull();
  expect(rpc).not.toHaveBeenCalled();
});
it('standalone verifier sanitizes provider failure and rejects oversized tokens before access', async () => {
  expect(await verifyOwner('x'.repeat(16385))).toBeNull();
  expect(getUser).not.toHaveBeenCalled();
  getUser.mockRejectedValue(new Error('private auth details'));
  await expect(verifyOwner('fixture')).rejects.toThrow(/^Authentication unavailable$/);
  expect(rpc).not.toHaveBeenCalled();
});
it('uses explicit auth-server token verification and an owner-scoped mapping RPC', async () => {
  expect(await adapter.authenticate('token-fixture')).toBe(owner);
  expect(getUser).toHaveBeenCalledExactlyOnceWith('token-fixture');
  expect(await adapter.resolveCustomer(owner)).toBe('cus_fixture');
  expect(rpc).toHaveBeenCalledExactlyOnceWith('resolve_customer', { p_owner: owner });
});
it.each(['', 'token with spaces'])('rejects malformed tokens before the auth request: %s', async token => {
  expect(await adapter.authenticate(token)).toBeNull();
  expect(getUser).not.toHaveBeenCalled();
});
it.each([401, 403])('treats auth status %i as denied credentials', async status => {
  getUser.mockResolvedValue({ data: { user: null }, error: { status, message: 'private' } });
  expect(await adapter.authenticate('fixture')).toBeNull();
});
it('returns no identity for an absent verified user', async () => {
  getUser.mockResolvedValue({ data: { user: null }, error: null });
  expect(await adapter.authenticate('fixture')).toBeNull();
});
it.each([null, { data: { user: { id: owner } } }, { data: { user: { id: 'bad' } }, error: null },
  { data: { user: null }, error: { status: 500, message: 'private' } }])('sanitizes invalid/service auth responses %#', async result => {
  getUser.mockResolvedValue(result);
  await expect(adapter.authenticate('fixture')).rejects.toThrow(/^Authentication unavailable$/);
});
it('sanitizes thrown auth errors', async () => {
  getUser.mockRejectedValue(new Error('secret bearer'));
  await expect(adapter.authenticate('fixture')).rejects.toThrow(/^Authentication unavailable$/);
});
it('returns null for an unprovisioned owner without discovery or creation', async () => {
  rpc.mockResolvedValue({ data: [], error: null });
  expect(await adapter.resolveCustomer(owner)).toBeNull();
  expect(rpc).toHaveBeenCalledTimes(1);
});
it.each([null, [{ owner_id: 'wrong', customer_id: 'cus_fixture' }], [{ owner_id: owner, customer_id: '' }],
  [{ owner_id: owner, customer_id: 'cus_one' }, { owner_id: owner, customer_id: 'cus_two' }]])(
  'rejects malformed or conflicting mappings %#', async data => {
    rpc.mockResolvedValue({ data, error: null });
    await expect(adapter.resolveCustomer(owner)).rejects.toThrow(/^Customer mapping unavailable$/);
  });
it('sanitizes database errors', async () => {
  rpc.mockRejectedValue(new Error('private database detail'));
  await expect(adapter.resolveCustomer(owner)).rejects.toThrow(/^Customer mapping unavailable$/);
});
it('rejects invalid owners before querying mappings', async () => {
  await expect(adapter.resolveCustomer('bad')).rejects.toThrow('Invalid customer');
  expect(rpc).not.toHaveBeenCalled();
});
it.each([{ provider_account_id: 'acct_other' }, { livemode: true }, { livemode: undefined }])('rejects mismatched provider context %#', async change => {
  rpc.mockResolvedValue({ data: [{ owner_id: owner, customer_id: 'cus_fixture', provider_account_id: 'acct_fixture', livemode: false, ...change }], error: null });
  await expect(adapter.resolveCustomer(owner)).rejects.toThrow('Customer mapping unavailable');
});
