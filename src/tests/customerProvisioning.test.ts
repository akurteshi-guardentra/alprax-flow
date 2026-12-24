import { beforeEach, expect, it, vi } from 'vitest';
import { verifyAndRegisterCustomer } from '../../supabase/functions/_shared/customer-provisioning';
const owner = '11111111-1111-4111-8111-111111111111';
const context = { accountId: 'acct_fixture', livemode: false };
const customer = { id: 'cus_fixture', object: 'customer', livemode: false,
  metadata: { alprax_owner_id: owner, alprax_provisioning_version: '1' } };
const deps = { currentAccount: vi.fn(), retrieveCustomer: vi.fn(), register: vi.fn() };
beforeEach(() => {
  vi.resetAllMocks();
  deps.currentAccount.mockResolvedValue({ id: 'acct_fixture' });
  deps.retrieveCustomer.mockResolvedValue(customer);
  deps.register.mockResolvedValue('cus_fixture');
});
it('registers only verified customer evidence and persists provider context', async () => {
  expect(await verifyAndRegisterCustomer(owner, 'cus_fixture', context, deps)).toEqual({ ownerId: owner, customerId: 'cus_fixture', ...context });
  expect(deps.retrieveCustomer).toHaveBeenCalledWith('cus_fixture');
  expect(deps.register).toHaveBeenCalledWith({ ownerId: owner, customerId: 'cus_fixture', ...context });
});
it('rejects a wrong account before even retrieving the customer', async () => {
  deps.currentAccount.mockResolvedValue({ id: 'acct_wrong' });
  await expect(verifyAndRegisterCustomer(owner, 'cus_fixture', context, deps)).rejects.toThrow('reconciliation');
  expect(deps.retrieveCustomer).not.toHaveBeenCalled();
  expect(deps.register).not.toHaveBeenCalled();
});
it.each([{ deleted: true }, { livemode: true }, { livemode: 'false' }, { id: 'cus_other' },
  { metadata: {} }, { metadata: { alprax_owner_id: 'wrong', alprax_provisioning_version: '1' } },
  { metadata: { alprax_owner_id: owner, alprax_provisioning_version: 'legacy' } }])('rejects invalid customer evidence %#', async change => {
  deps.retrieveCustomer.mockResolvedValue({ ...customer, ...change });
  await expect(verifyAndRegisterCustomer(owner, 'cus_fixture', context, deps)).rejects.toThrow('reconciliation');
  expect(deps.register).not.toHaveBeenCalled();
});
it('does not fall back to registration when provider lookup fails', async () => {
  deps.retrieveCustomer.mockRejectedValue(new Error('private provider detail'));
  await expect(verifyAndRegisterCustomer(owner, 'cus_fixture', context, deps)).rejects.toThrow(/^Customer provisioning requires reconciliation$/);
  expect(deps.register).not.toHaveBeenCalled();
});
it('rejects inconsistent registration result', async () => {
  deps.register.mockResolvedValue('cus_other');
  await expect(verifyAndRegisterCustomer(owner, 'cus_fixture', context, deps)).rejects.toThrow('reconciliation');
});
it('rejects malformed operator input before any provider action', async () => {
  await expect(verifyAndRegisterCustomer('wrong', 'cus_fixture', context, deps)).rejects.toThrow('Invalid provisioning');
  expect(deps.currentAccount).not.toHaveBeenCalled();
});
