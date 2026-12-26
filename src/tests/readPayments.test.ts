import { afterEach, expect, it, vi } from 'vitest';
import { readPayments } from '@/lib/stellar/read-payments';

const op = (over: object) => ({ id: '1', type: 'payment', created_at: '2026-12-26T11:44:30Z', transaction_hash: 'h1',
  transaction_successful: true, asset_type: 'native', amount: '1.5000000', from: 'ME', to: 'YOU', ...over });
const answer = (records: unknown, status = 200) => vi.stubGlobal('fetch', vi.fn(async () =>
  new Response(JSON.stringify({ _embedded: { records } }), { status })));
afterEach(() => vi.unstubAllGlobals());

it('tells sent, received and first test money apart', async () => {
  answer([op({}), op({ id: '2', from: 'YOU', to: 'ME' }), op({ id: '3', type: 'account_merge' }),
    op({ id: '4', type: 'create_account', from: undefined, to: undefined, amount: undefined, starting_balance: '10000.0000000', funder: 'BOT', account: 'ME' })]);
  const rows = await readPayments('ME', 'owner');
  expect(rows[0].confirmation_id).toBe('h1');
  expect(rows.map(row => [row.id, row.transaction_type, row.amount, row.status, row.user_id])).toEqual([
    ['1', 'sent', 1.5, 'completed', 'owner'], ['2', 'received', 1.5, 'completed', 'owner'], ['4', 'funding', 10000, 'completed', 'owner']]);
});

it('knows an account without payments from a failed lookup', async () => {
  answer(undefined, 404);
  expect(await readPayments('ME', 'owner')).toEqual([]);
  answer(undefined, 500);
  await expect(readPayments('ME', 'owner')).rejects.toThrow();
  answer([op({ from: 'A', to: 'B' })]);
  await expect(readPayments('ME', 'owner')).rejects.toThrow();
});
