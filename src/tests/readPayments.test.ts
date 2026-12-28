import { afterEach, expect, it, vi } from 'vitest';
const US = vi.hoisted(() => `G${'A'.repeat(55)}`);
vi.mock('@/services/stellar/euro-config', () => ({ euroIssuer: US }));
import { readPayments } from '@/lib/stellar/read-payments';
import { readEuros } from '@/lib/stellar/read-euros';

const op = (over: object) => ({ id: '1', type: 'payment', created_at: '2026-12-26T11:44:30Z', transaction_hash: 'outer',
  transaction: { inner_transaction: { hash: 'inner-hash' } }, transaction_successful: true, asset_type: 'credit_alphanum4',
  asset_code: 'EUR', asset_issuer: US, amount: '1.5000000', from: 'ME', to: 'YOU', ...over });
const answer = (body: unknown, status = 200) => vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(body), { status })));
const payments = (records: unknown, status = 200) => answer({ _embedded: { records } }, status);
afterEach(() => vi.unstubAllGlobals());

it('tells sent, received and welcome money apart, and finds a payment by its own hash', async () => {
  payments([op({}), op({ id: '2', from: 'YOU', to: 'ME' }), op({ id: '3', type: 'account_merge' }),
    op({ id: '4', from: US, to: 'ME', amount: '250.0000000', transaction: {}, transaction_hash: 'opening' })]);
  const rows = await readPayments('ME', 'owner');
  expect(rows.map(row => [row.id, row.transaction_type, row.amount, row.from_asset, row.status, row.user_id, row.stellar_tx_hash])).toEqual([
    ['1', 'sent', 1.5, 'EUR', 'completed', 'owner', 'inner-hash'], ['2', 'received', 1.5, 'EUR', 'completed', 'owner', 'inner-hash'],
    ['4', 'funding', 250, 'EUR', 'completed', 'owner', 'opening']]);
});

it('leaves out everything that is not our own euros', async () => {
  payments([op({ asset_type: 'native', asset_code: undefined, asset_issuer: undefined }), op({ asset_issuer: 'G-SOMEONE-ELSE' }), op({ asset_code: 'USD' }), op({ type: 'create_account' })]);
  expect(await readPayments('ME', 'owner')).toEqual([]);
});

it('knows an account without payments from a failed lookup', async () => {
  payments(undefined, 404);
  expect(await readPayments('ME', 'owner')).toEqual([]);
  payments(undefined, 500);
  await expect(readPayments('ME', 'owner')).rejects.toThrow();
  payments([op({ from: 'A', to: 'B' })]);
  await expect(readPayments('ME', 'owner')).rejects.toThrow();
});

it('reads a balance only from an account that is ready for our euros', async () => {
  const account = (line: object, signers = [{ key: 'ME' }, { key: US }]) => answer({ account_id: 'ME', signers,
    balances: [{ asset_type: 'native', balance: '10000.0000000' }, { asset_type: 'credit_alphanum4', asset_code: 'EUR', asset_issuer: US, is_authorized: true, balance: '249.9900000', ...line }] });
  account({}); expect(await readEuros('ME')).toBe(249.99);
  account({ balance: '0.0000000' }); expect(await readEuros('ME')).toBe(0);
  account({ asset_issuer: 'G-SOMEONE-ELSE' }); expect(await readEuros('ME')).toBeNull();
  account({ is_authorized: false }); expect(await readEuros('ME')).toBeNull();
  account({}, [{ key: 'ME' }]); expect(await readEuros('ME')).toBeNull();
  answer({}, 404); expect(await readEuros('ME')).toBeNull();
  answer({}, 503); await expect(readEuros('ME')).rejects.toThrow();
  account({ balance: '1e2' }); await expect(readEuros('ME')).rejects.toThrow();
});
