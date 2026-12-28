import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({
  getUser: vi.fn(), from: vi.fn(), balance: vi.fn(),
  capture: vi.fn(() => { throw new Error('Creation forbidden in projection tests'); }),
  create: vi.fn(() => { throw new Error('Creation forbidden in projection tests'); }),
  fetch: vi.fn(() => { throw new Error('Network forbidden in projection tests'); }),
}));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { auth: { getUser: mocks.getUser }, from: mocks.from } }));
vi.mock('@/lib/stellar/enhanced-account', () => ({ captureCreationOwner: mocks.capture, createStellarAccountForUser: mocks.create }));
vi.mock('@/lib/stellar/read-euros', () => ({ readEuros: mocks.balance }));
vi.mock('@/services/stellar/euro-config', () => ({ eurosEnabled: true }));
vi.mock('@/lib/currency/abstractionLayer', () => ({ generateAccountId: () => { throw new Error('Identifier generation forbidden'); } }));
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
  mocks.balance.mockResolvedValue(249.99);
  vi.stubGlobal('fetch', mocks.fetch);
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  expect(mocks.capture).not.toHaveBeenCalled(); expect(mocks.create).not.toHaveBeenCalled(); expect(mocks.fetch).not.toHaveBeenCalled();
  vi.restoreAllMocks(); vi.unstubAllGlobals();
});

describe('AbstractAccountService public projection', () => {
  it('shows exactly the euros in the account, without wallet internals', async () => {
    const { profileQuery, accountQuery } = accountRows({ user_account_id: 'ALF-12345678' });
    expect(await AbstractAccountService.getAccount('owner')).toEqual({ accountId: 'ALF-12345678', balance: 249.99, currency: 'EUR', createdAt, status: 'active' });
    expect(mocks.balance).toHaveBeenCalledExactlyOnceWith('public-only-fixture');
    expect(profileQuery.eq).toHaveBeenCalledWith('id', 'owner');
    expect(accountQuery.order).toHaveBeenCalledWith('is_primary', { ascending: false });
    expect(accountQuery.limit).toHaveBeenCalledWith(1);
    expect(accountQuery.maybeSingle).toHaveBeenCalledOnce();
  });

  it('has no account to show while the wallet can not hold euros yet', async () => {
    accountRows({ user_account_id: 'ALF-12345678' });
    mocks.balance.mockResolvedValue(null);
    expect(await AbstractAccountService.getAccount()).toBeNull();
  });

  it('asks an account from before the euros to finish setting up, and no one twice', async () => {
    const rows = (id: string | null) => { query({ user_account_id: id }); query({ user_id: 'owner', public_key: 'public-only-fixture' }); };
    rows('ALF-12345678'); expect(await AbstractAccountService.isReady('owner')).toBe(true);
    mocks.balance.mockResolvedValue(0);
    rows('ALF-12345678'); expect(await AbstractAccountService.isReady('owner')).toBe(true);
    rows(null); expect(await AbstractAccountService.isReady('owner')).toBe(false);
    mocks.balance.mockResolvedValue(null);
    rows('ALF-12345678'); expect(await AbstractAccountService.isReady('owner')).toBe(false);
    mocks.balance.mockRejectedValue(new Error('offline'));
    rows('ALF-12345678'); await expect(AbstractAccountService.isReady('owner')).rejects.toThrow('offline');
  });

  it('preserves the current missing-profile presentation without inventing an identifier', async () => {
    accountRows(null);
    expect(await AbstractAccountService.getAccount()).toMatchObject({ accountId: 'N/A', balance: 249.99 });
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
