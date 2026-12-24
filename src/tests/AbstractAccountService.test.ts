import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({
  getUser: vi.fn(), from: vi.fn(), balance: vi.fn(), convert: vi.fn(),
  capture: vi.fn(() => { throw new Error('Creation forbidden in projection tests'); }),
  create: vi.fn(() => { throw new Error('Creation forbidden in projection tests'); }),
  fetch: vi.fn(() => { throw new Error('Network forbidden in projection tests'); }),
}));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { auth: { getUser: mocks.getUser }, from: mocks.from } }));
vi.mock('@/lib/stellar/enhanced-account', () => ({ captureCreationOwner: mocks.capture, createStellarAccountForUser: mocks.create }));
vi.mock('@/lib/stellar/utils', () => ({ getBalance: mocks.balance }));
vi.mock('@/lib/currency/abstractionLayer', () => ({ convertXLMToFiat: mocks.convert, generateAccountId: () => { throw new Error('Identifier generation forbidden'); } }));
vi.mock('@stellar/stellar-sdk', () => { throw new Error('Real SDK forbidden'); });
vi.mock('@/lib/stellar/config', () => { throw new Error('Real network configuration forbidden'); });
vi.mock('@/lib/security/encryption', () => { throw new Error('Real encryption forbidden'); });
import { AbstractAccountService } from '@/services/account/AbstractAccountService';

function query(data: unknown) {
  const chain = { select: vi.fn(), eq: vi.fn(), order: vi.fn(), limit: vi.fn(), maybeSingle: vi.fn().mockResolvedValue({ data, error: null }) };
  for (const key of ['select', 'eq', 'order', 'limit'] as const) chain[key].mockReturnValue(chain);
  mocks.from.mockReturnValueOnce(chain);
  return chain;
}
const createdAt = '2026-01-02T03:04:05Z';
function accountRows(profile: unknown) {
  const profileQuery = query(profile);
  const accountQuery = query({ public_key: 'public-only-fixture', created_at: createdAt });
  return { profileQuery, accountQuery };
}
beforeEach(() => {
  vi.clearAllMocks(); mocks.from.mockReset();
  mocks.getUser.mockResolvedValue({ data: { user: { id: 'owner' } }, error: null });
  mocks.balance.mockResolvedValue([{ asset: 'XLM', balance: '1000.2500000' }]);
  mocks.convert.mockResolvedValue(502.5);
  vi.stubGlobal('fetch', mocks.fetch);
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  expect(mocks.capture).not.toHaveBeenCalled(); expect(mocks.create).not.toHaveBeenCalled(); expect(mocks.fetch).not.toHaveBeenCalled();
  vi.restoreAllMocks(); vi.unstubAllGlobals();
});

describe('AbstractAccountService public projection', () => {
  it.each(['USD', 'EUR', 'GBP'] as const)('projects a nonzero account in %s without wallet internals', async currency => {
    const { profileQuery, accountQuery } = accountRows({ user_account_id: 'ALF-12345678', preferred_currency: currency });
    const account = await AbstractAccountService.getAccount('owner');
    expect(account).toEqual({ accountId: 'ALF-12345678', balance: 502.5, currency, createdAt, status: 'active' });
    expect(mocks.convert).toHaveBeenCalledExactlyOnceWith(1000.25, currency);
    expect(mocks.balance).toHaveBeenCalledExactlyOnceWith('public-only-fixture');
    expect(profileQuery.eq).toHaveBeenCalledWith('id', 'owner');
    expect(accountQuery.order).toHaveBeenCalledWith('is_primary', { ascending: false });
    expect(accountQuery.limit).toHaveBeenCalledWith(1);
    expect(accountQuery.maybeSingle).toHaveBeenCalledOnce();
  });

  it('uses the existing USD default for an unsupported stored preference', async () => {
    accountRows({ user_account_id: 'ALF-12345678', preferred_currency: 'unsupported' });
    expect(await AbstractAccountService.getAccount()).toMatchObject({ currency: 'USD' });
    expect(mocks.convert).toHaveBeenCalledWith(1000.25, 'USD');
  });

  it('preserves the current missing-profile presentation without inventing an identifier', async () => {
    accountRows(null);
    expect(await AbstractAccountService.getAccount()).toEqual({ accountId: 'N/A', balance: 502.5, currency: 'USD', createdAt, status: 'active' });
  });

  it('writes the supported currency to the verified profile', async () => {
    const eq = vi.fn().mockResolvedValue({ error: null });
    const update = vi.fn(() => ({ eq }));
    mocks.from.mockReturnValue({ update });
    expect(await AbstractAccountService.updatePreferredCurrency('owner', 'EUR')).toBe(true);
    expect(mocks.from).toHaveBeenCalledExactlyOnceWith('profiles');
    expect(update).toHaveBeenCalledExactlyOnceWith({ preferred_currency: 'EUR' });
    expect(eq).toHaveBeenCalledExactlyOnceWith('id', 'owner');
  });

  it.each(['database', 'rejection'] as const)('reports %s currency write failure honestly', async mode => {
    const eq = vi.fn();
    if (mode === 'database') eq.mockResolvedValue({ error: new Error('private detail') });
    else eq.mockRejectedValue(new Error('private detail'));
    mocks.from.mockReturnValue({ update: vi.fn(() => ({ eq })) });
    expect(await AbstractAccountService.updatePreferredCurrency('owner', 'GBP')).toBe(false);
    if (mode === 'rejection') expect(console.error).toHaveBeenCalledExactlyOnceWith('Error updating preferred currency');
    else expect(console.error).not.toHaveBeenCalled();
  });
});
