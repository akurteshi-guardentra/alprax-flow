import { describe, expect, it, vi } from 'vitest';
import { createAttemptRepository } from '../../supabase/functions/_shared/payment-attempt-repository';
import type { AttemptRequest, PaymentAttempt, ProviderPayment } from '../../supabase/functions/_shared/payment-recovery';

const id = '11111111-1111-4111-8111-111111111111';
const owner = '22222222-2222-4222-8222-222222222222';
const request: AttemptRequest = { ownerId: owner, requestKey: 'request-1', customerId: 'cus_fixture', amountMinor: 1050, currency: 'usd' };
const row = { id, owner_id: owner, idempotency_key: 'request-1', customer_id: 'cus_fixture',
  amount_minor: '1050', currency: 'usd', created_at: '2026-10-31T12:00:00+00:00', provider_id: null, state: 'reserved' };
const attempt: PaymentAttempt = { ...request, id, createdAtMs: Date.parse(row.created_at), providerId: null, state: 'reserved' };
const payment: ProviderPayment = { id: 'pi_fixture', customerId: 'cus_fixture', amountMinor: 1050, currency: 'usd',
  attemptId: id, ownerId: owner, status: 'requires_payment_method' };
const message = 'Payment attempt persistence requires reconciliation';
function setup(data: unknown = [row]) {
  const rpc = vi.fn().mockResolvedValueOnce({ data: id, error: null }).mockResolvedValueOnce({ data, error: null });
  return { rpc, repo: createAttemptRepository(rpc) };
}
describe('candidate payment repository RPC adapter', () => {
  it('reserves then reads committed persisted fields through exact RPC arguments', async () => {
    const { rpc, repo } = setup();
    expect(await repo.reserve(request)).toEqual(attempt);
    expect(rpc.mock.calls).toEqual([
      ['reserve_attempt', { p_owner: owner, p_key: 'request-1', p_customer: 'cus_fixture', p_amount: 1050, p_currency: 'usd' }],
      ['read_attempt', { p_attempt: id, p_owner: owner }],
    ]);
  });
  it('accepts a numeric PostgreSQL integer as well as a canonical bigint string', async () => {
    const { repo } = setup([{ ...row, amount_minor: 1050 }]);
    expect((await repo.reserve(request)).amountMinor).toBe(1050);
  });
  it('binds only authoritative evidence then reads and verifies the resulting mapping', async () => {
    const { rpc, repo } = setup([{ ...row, provider_id: 'pi_fixture', state: 'created' }]);
    expect(await repo.bind(attempt, payment)).toEqual({ ...attempt, providerId: 'pi_fixture', state: 'created' });
    expect(rpc.mock.calls[0]).toEqual(['bind_provider_attempt', {
      p_attempt: id, p_owner: owner, p_provider: 'pi_fixture', p_customer: 'cus_fixture', p_amount: 1050, p_currency: 'usd',
    }]);
    expect(rpc.mock.calls[1]).toEqual(['read_attempt', { p_attempt: id, p_owner: owner }]);
  });
  it.each([null, [], [row, row], row])('requires exactly one row in the read response %#', async data => {
    await expect(setup(data).repo.reserve(request)).rejects.toThrow(message);
  });
  it.each([
    { amount_minor: '9007199254740993' }, { amount_minor: '1e3' }, { amount_minor: '1050.0' }, { amount_minor: -1 },
    { created_at: 'not-a-date' }, { created_at: '2026-02-30T12:00:00Z' }, { created_at: '2026-10-31T12:00:00' },
    { created_at: null }, { id: 'wrong' }, { owner_id: id }, { currency: 'eur' }, { customer_id: 'wrong' },
    { idempotency_key: 'wrong' }, { state: 'unknown' }, { state: 'created', provider_id: null }, { provider_id: 'pi_fixture' },
  ])('rejects malformed or mismatched persisted fields %#', async overrides => {
    await expect(setup([{ ...row, ...overrides }]).repo.reserve(request)).rejects.toThrow(message);
  });
  it('rejects an invalid reservation ID without attempting a read', async () => {
    const rpc = vi.fn().mockResolvedValue({ data: ['not-a-scalar-id'], error: null });
    await expect(createAttemptRepository(rpc).reserve(request)).rejects.toThrow(message);
    expect(rpc).toHaveBeenCalledOnce();
  });
  it.each([null, 'private database message'])('does not leak RPC rejection or error payload %#', async payload => {
    const rpc = payload === null ? vi.fn().mockRejectedValue(new Error('private database message'))
      : vi.fn().mockResolvedValue({ data: null, error: payload });
    await expect(createAttemptRepository(rpc).reserve(request)).rejects.toThrow(message);
    await expect(createAttemptRepository(rpc).reserve(request)).rejects.not.toThrow('private database message');
  });
  it('rejects invalid input before contacting RPC', async () => {
    const { rpc, repo } = setup();
    await expect(repo.reserve({ ...request, amountMinor: 1.5 })).rejects.toThrow(message);
    expect(rpc).not.toHaveBeenCalled();
  });
  it('rejects provider evidence mismatch before binding', async () => {
    const { rpc, repo } = setup();
    await expect(repo.bind(attempt, { ...payment, ownerId: id })).rejects.toThrow(message);
    expect(rpc).not.toHaveBeenCalled();
  });
  it.each([
    { provider_id: 'pi_other', state: 'created' },
    { provider_id: 'pi_fixture', state: 'canceled' },
    { provider_id: 'pi_fixture', state: 'created', created_at: '2026-10-31T13:00:00Z' },
  ])('rejects inconsistent bind readback %#', async overrides => {
    await expect(setup([{ ...row, ...overrides }]).repo.bind(attempt, payment)).rejects.toThrow(message);
  });
});
