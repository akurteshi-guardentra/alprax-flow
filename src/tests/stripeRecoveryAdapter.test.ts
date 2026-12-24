import { describe, expect, it, vi } from 'vitest';
import { createStripeRecoveryProvider } from '../../supabase/functions/_shared/stripe-recovery-provider';

const attemptId = '11111111-1111-4111-8111-111111111111';
const ownerId = '22222222-2222-4222-8222-222222222222';
const input = { amountMinor: 1050, currency: 'usd' as const, customerId: 'cus_fixture', metadata: { attemptId, ownerId } };
const context = { accountId: 'acct_fixture', livemode: false };
const key = `alprax-attempt-v1:${attemptId}`;
function setup(overrides: Record<string, unknown> = {}) {
  const raw = { object: 'payment_intent', livemode: false, id: 'pi_fixture', customer: 'cus_fixture', amount: 1050, currency: 'usd',
    status: 'requires_payment_method', metadata: { alprax_attempt_id: attemptId, alprax_owner_id: ownerId },
    client_secret: 'must-not-escape', ...overrides };
  const client = { currentAccount: vi.fn().mockResolvedValue({ object: 'account', id: 'acct_fixture' }), paymentIntents: { create: vi.fn().mockResolvedValue(raw), retrieve: vi.fn().mockResolvedValue(raw) } };
  return { client, adapter: createStripeRecoveryProvider(client, context) };
}
describe('Stripe recovery adapter', () => {
  it.each([null, {}, { id: 'acct_other', object: 'account' }, { id: 'acct_fixture', object: 'customer' }])('rejects invalid authenticated account before payment effects %#', async account => {
    const { client, adapter } = setup(); client.currentAccount.mockResolvedValue(account);
    await expect(adapter.create(input, key)).rejects.toThrow(/^Provider creation requires recovery$/);
    await expect(adapter.retrieve('pi_fixture')).rejects.toThrow(/^Provider retrieval requires recovery$/);
    await expect(adapter.retrieveConfirmation('pi_fixture')).rejects.toThrow(/^Provider confirmation requires reconciliation$/);
    expect(client.paymentIntents.create).not.toHaveBeenCalled(); expect(client.paymentIntents.retrieve).not.toHaveBeenCalled();
  });
  it.each([{ livemode: true }, { livemode: 'false' }, { livemode: null }, { livemode: undefined }, { object: 'charge' }, { object: undefined }])('rejects mode or object mismatch on every response %#', async override => {
    const { adapter } = setup({ status: 'succeeded', amount_received: 1050, ...override });
    await expect(adapter.create(input, key)).rejects.toThrow(/^Provider creation requires recovery$/);
    await expect(adapter.retrieve('pi_fixture')).rejects.toThrow(/^Provider retrieval requires recovery$/);
    await expect(adapter.retrieveConfirmation('pi_fixture')).rejects.toThrow(/^Provider confirmation requires reconciliation$/);
  });
  it('copies expected context and snapshots SDK capabilities', async () => {
    const { client } = setup(); const mutable = { ...context };
    const adapter = createStripeRecoveryProvider(client, mutable);
    mutable.accountId = 'acct_other'; mutable.livemode = true;
    const original = client.paymentIntents.create;
    client.currentAccount = vi.fn().mockResolvedValue({ id: 'acct_other', object: 'account' });
    client.paymentIntents.create = vi.fn().mockRejectedValue(new Error('replaced'));
    await expect(adapter.create(input, key)).resolves.toMatchObject({ id: 'pi_fixture' });
    expect(original).toHaveBeenCalledTimes(1); expect(client.paymentIntents.create).not.toHaveBeenCalled();
  });
  it('rechecks authenticated account for each operation and sanitizes failures', async () => {
    const { client, adapter } = setup(); await adapter.retrieve('pi_fixture');
    client.currentAccount.mockRejectedValue(new Error('credential-secret'));
    await expect(adapter.retrieve('pi_fixture')).rejects.toThrow(/^Provider retrieval requires recovery$/);
    expect(client.paymentIntents.retrieve).toHaveBeenCalledTimes(1);
  });
  it('snapshots validated creation fields before awaiting account verification', async () => {
    const { client, adapter } = setup(); let resolve!: (value: unknown) => void;
    client.currentAccount.mockReturnValue(new Promise(r => { resolve = r; }));
    const mutable = { ...input, metadata: { ...input.metadata } };
    const result = adapter.create(mutable, key); mutable.amountMinor = 2000; mutable.metadata.ownerId = attemptId;
    resolve({ id: 'acct_fixture', object: 'account' }); await result;
    expect(client.paymentIntents.create).toHaveBeenCalledWith(expect.objectContaining({ amount: 1050, metadata: { alprax_attempt_id: attemptId, alprax_owner_id: ownerId } }), { idempotencyKey: key });
  });
  it('rejects invalid expected context before any SDK effects', () => {
    const { client } = setup();
    expect(() => createStripeRecoveryProvider(client, { accountId: '', livemode: false })).toThrow('Invalid provider context');
    expect(client.currentAccount).not.toHaveBeenCalled(); expect(client.paymentIntents.create).not.toHaveBeenCalled();
  });
  it('preserves minor units, server metadata and idempotency option without confirming payment', async () => {
    const { client, adapter } = setup();
    const result = await adapter.create(input, key);
    expect(client.paymentIntents.create).toHaveBeenCalledWith({ amount: 1050, currency: 'usd', customer: 'cus_fixture', confirm: false,
      metadata: { alprax_attempt_id: attemptId, alprax_owner_id: ownerId } }, { idempotencyKey: key });
    expect(result).toEqual({ id: 'pi_fixture', customerId: 'cus_fixture', amountMinor: 1050, currency: 'usd',
      attemptId, ownerId, status: 'requires_payment_method' });
    expect(JSON.stringify(result)).not.toContain('must-not-escape');
  });
  it('parses an expanded customer and retrieves only the requested intent', async () => {
    const { adapter, client } = setup({ customer: { id: 'cus_fixture', object: 'customer' } });
    expect((await adapter.retrieve('pi_fixture')).customerId).toBe('cus_fixture');
    expect(client.paymentIntents.retrieve).toHaveBeenCalledExactlyOnceWith('pi_fixture');
    expect(client.paymentIntents.create).not.toHaveBeenCalled();
  });
  it.each([
    { customer: { id: 'cus_fixture', deleted: true } }, { customer: null },
    { amount: 1.5 }, { amount: Number.MAX_SAFE_INTEGER + 1 }, { amount: '1050' },
    { metadata: null }, { metadata: {} }, { currency: 'eur' }, { status: 'unknown' }, { id: 'wrong' },
  ])('rejects malformed provider evidence %#', async override => {
    const { adapter } = setup(override);
    await expect(adapter.retrieve('pi_fixture')).rejects.toThrow('Provider retrieval requires recovery');
  });
  it('rejects a different returned payment ID', async () => {
    const { adapter } = setup({ id: 'pi_another' });
    await expect(adapter.retrieve('pi_fixture')).rejects.toThrow('Provider retrieval requires recovery');
  });
  it('rejects creation evidence for another customer', async () => {
    const { adapter } = setup({ customer: 'cus_another' });
    await expect(adapter.create(input, key)).rejects.toThrow('Provider creation requires recovery');
  });
  it('rejects fractional amount and a caller-controlled retry token before SDK calls', async () => {
    const { adapter, client } = setup();
    await expect(adapter.create({ ...input, amountMinor: 1.5 }, key)).rejects.toThrow();
    await expect(adapter.create(input, 'arbitrary-token')).rejects.toThrow();
    await expect(adapter.retrieve('not-a-provider-id')).rejects.toThrow();
    expect(client.paymentIntents.create).not.toHaveBeenCalled();
    expect(client.paymentIntents.retrieve).not.toHaveBeenCalled();
  });
  it('redacts provider error details and never retries retrieval as creation', async () => {
    const { adapter, client } = setup();
    client.paymentIntents.retrieve.mockRejectedValue(new Error('secret=must-not-escape'));
    await expect(adapter.retrieve('pi_fixture')).rejects.toThrow(/^Provider retrieval requires recovery$/);
    expect(client.paymentIntents.create).not.toHaveBeenCalled();
    client.paymentIntents.create.mockRejectedValue(new Error('secret=must-not-escape'));
    await expect(adapter.create(input, key)).rejects.toThrow(/^Provider creation requires recovery$/);
  });
});
