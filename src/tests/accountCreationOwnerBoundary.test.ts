import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ session: { user: { id: 'owner-a' }, access_token: 'token-a', refresh_token: 'refresh-a' },
  listeners: new Set<(event: string, session: unknown) => void>(), getUser: vi.fn(), from: vi.fn(), random: vi.fn(), encrypt: vi.fn(), fetch: vi.fn(), balance: vi.fn(), convert: vi.fn(), generate: vi.fn(), load: vi.fn(), unsubscribe: vi.fn() }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { auth: {
  getSession: vi.fn(async () => ({ data: { session: mocks.session }, error: null })), getUser: mocks.getUser,
  onAuthStateChange: (listener: (event: string, session: unknown) => void) => { mocks.listeners.add(listener); return { data: { subscription: { unsubscribe: () => { mocks.listeners.delete(listener); mocks.unsubscribe(); } } } }; },
}, from: mocks.from } }));
vi.mock('@stellar/stellar-sdk', () => ({ Keypair: { random: mocks.random } }));
vi.mock('@/lib/security/encryption', () => ({ encryptStellarSecret: mocks.encrypt }));
vi.mock('@/lib/stellar/config', () => ({ server: { loadAccount: mocks.load } }));
vi.mock('@/lib/stellar/utils', () => ({ getBalance: mocks.balance }));
vi.mock('@/lib/currency/abstractionLayer', () => ({ generateAccountId: mocks.generate, convertXLMToFiat: mocks.convert }));
import { createStellarAccountForUser, ensureSufficientFunds } from '@/lib/stellar/enhanced-account';
import { AbstractAccountService } from '@/services/account/AbstractAccountService';
const row = { id: 'wallet-a', user_id: 'owner-a', public_key: 'public-a', encrypted_secret: 'cipher-a' };
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(r => { resolve = r; }); return { promise, resolve }; }
function query(data: unknown, error: unknown = null) {
  const result = { data, error };
  const builder = { select: vi.fn(), eq: vi.fn(), is: vi.fn(), insert: vi.fn(), update: vi.fn(), setHeader: vi.fn(), single: vi.fn(), maybeSingle: vi.fn() };
  for (const name of ['select', 'eq', 'is', 'insert', 'update', 'setHeader'] as const) builder[name].mockReturnValue(builder);
  builder.single.mockResolvedValue(result); builder.maybeSingle.mockResolvedValue(result);
  mocks.from.mockReturnValueOnce(builder);
  return builder;
}
function changeOwner() {
  mocks.session = { user: { id: 'owner-b' }, access_token: 'token-b', refresh_token: 'refresh-b' };
  for (const listener of mocks.listeners) listener('SIGNED_IN', mocks.session);
}
beforeEach(() => {
  vi.clearAllMocks(); mocks.from.mockReset(); mocks.listeners.clear();
  mocks.session = { user: { id: 'owner-a' }, access_token: 'token-a', refresh_token: 'refresh-a' };
  mocks.getUser.mockImplementation(async () => ({ data: { user: { id: mocks.session.user.id } }, error: null }));
  mocks.random.mockReturnValue({ publicKey: () => 'public-a', secret: () => 'mock-secret' });
  mocks.encrypt.mockResolvedValue('cipher-a'); mocks.fetch.mockResolvedValue({ ok: true });
  mocks.generate.mockReturnValue('ALF-NEW'); vi.stubGlobal('fetch', mocks.fetch);
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });
describe('creation owner boundaries', () => {
  it('does not equate accepted funding with sufficient observed balance', async () => {
    query(row); mocks.load.mockResolvedValue({ balances: [{ asset_type: 'native', balance: '0' }] });
    await expect(ensureSufficientFunds({ id: row.id, publicKey: row.public_key, encryptedSecret: row.encrypted_secret }, 'owner-a')).resolves.toBe(false);
    expect(mocks.fetch).toHaveBeenCalledTimes(1); expect(mocks.load).toHaveBeenCalledTimes(2);
  });
  it('fails closed when postfund balance cannot be read', async () => {
    query(row); mocks.load.mockResolvedValueOnce({ balances: [{ asset_type: 'native', balance: '0' }] }).mockRejectedValueOnce(new Error('network unavailable'));
    await expect(ensureSufficientFunds({ id: row.id, publicKey: row.public_key, encryptedSecret: row.encrypted_secret }, 'owner-a')).resolves.toBe(false);
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
  });
  it('returns sufficient only after reading the bound public key balance', async () => {
    query(row); mocks.load.mockResolvedValueOnce({ balances: [{ asset_type: 'native', balance: '0' }] }).mockResolvedValueOnce({ balances: [{ asset_type: 'native', balance: '10' }] });
    await expect(ensureSufficientFunds({ id: row.id, publicKey: row.public_key, encryptedSecret: row.encrypted_secret }, 'owner-a')).resolves.toBe(true);
    expect(mocks.load).toHaveBeenNthCalledWith(2, row.public_key); expect(mocks.fetch).toHaveBeenCalledTimes(1);
  });
  it.each([undefined, '', 'NaN', 'Infinity', '-1', ' 0', '0x10', '1e2', '0.00000001'])('refuses unknown or malformed native balance %s without funding', async (balance) => {
    query(row); mocks.load.mockResolvedValue({ balances: balance === undefined ? [] : [{ asset_type: 'native', balance }] });
    await expect(ensureSufficientFunds({ id: row.id, publicKey: row.public_key, encryptedSecret: row.encrypted_secret }, 'owner-a')).resolves.toBe(false);
    expect(mocks.fetch).not.toHaveBeenCalled();
  });
  it('rejects mismatched verified owner before key generation', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: { id: 'owner-b' } }, error: null });
    await expect(createStellarAccountForUser('owner-a')).rejects.toThrow();
    expect(mocks.random).not.toHaveBeenCalled(); expect(mocks.from).not.toHaveBeenCalled(); expect(mocks.listeners.size).toBe(0);
  });
  it('binds encryption, insert credentials and a single funding attempt; writes no financial history', async () => {
    const read = query(null); const insert = query(row);
    await expect(createStellarAccountForUser('owner-a')).resolves.toEqual({ id: row.id, publicKey: row.public_key, encryptedSecret: row.encrypted_secret });
    expect(read.eq).toHaveBeenCalledWith('user_id', 'owner-a');
    expect(mocks.encrypt).toHaveBeenCalledWith('mock-secret', 'owner-a');
    expect(insert.setHeader).toHaveBeenCalledWith('Authorization', 'Bearer token-a');
    expect(insert.insert).toHaveBeenCalledWith(expect.objectContaining({ user_id: 'owner-a' }));
    expect(mocks.fetch).toHaveBeenCalledTimes(1); expect(mocks.from.mock.calls.map(call => call[0])).toEqual(['stellar_accounts', 'stellar_accounts']);
    expect(mocks.listeners.size).toBe(0);
  });
  it('reuses existing wallet without generation, encryption or funding', async () => {
    query(row); await createStellarAccountForUser('owner-a');
    expect(mocks.random).not.toHaveBeenCalled(); expect(mocks.encrypt).not.toHaveBeenCalled(); expect(mocks.fetch).not.toHaveBeenCalled();
  });
  it('fails closed on ambiguous existing rows', async () => {
    query(null, { message: 'multiple rows' }); await expect(createStellarAccountForUser('owner-a')).rejects.toThrow(); expect(mocks.random).not.toHaveBeenCalled();
  });
  it('rejects stale encryption even after A-B-A session return', async () => {
    query(null); const encryption = deferred<string>(); mocks.encrypt.mockReturnValue(encryption.promise);
    const result = createStellarAccountForUser('owner-a'); await vi.waitFor(() => expect(mocks.encrypt).toHaveBeenCalled());
    const original = mocks.session; changeOwner(); mocks.session = original; for (const listener of mocks.listeners) listener('SIGNED_IN', original);
    encryption.resolve('cipher-a'); await expect(result).rejects.toThrow(); expect(mocks.from).toHaveBeenCalledTimes(1); expect(mocks.fetch).not.toHaveBeenCalled();
  });
  it('does not fund after owner switches while insert is pending', async () => {
    query(null); const insert = query(row); const pending = deferred<{data: typeof row; error: null}>(); insert.single.mockReturnValue(pending.promise);
    const result = createStellarAccountForUser('owner-a'); await vi.waitFor(() => expect(insert.single).toHaveBeenCalled()); changeOwner(); pending.resolve({ data: row, error: null });
    await expect(result).rejects.toThrow(); expect(mocks.fetch).not.toHaveBeenCalled();
  });
  it('does not retry ambiguous funding and does not publish stale success', async () => {
    query(null); query(row); const pending = deferred<{ok: boolean}>(); mocks.fetch.mockReturnValue(pending.promise);
    const result = createStellarAccountForUser('owner-a'); await vi.waitFor(() => expect(mocks.fetch).toHaveBeenCalled()); changeOwner(); pending.resolve({ ok: true });
    await expect(result).rejects.toThrow(); expect(mocks.fetch).toHaveBeenCalledTimes(1);
  });
  it('does not retry failed funding', async () => {
    query(null); query(row); mocks.fetch.mockRejectedValue(new Error('timeout')); await expect(createStellarAccountForUser('owner-a')).rejects.toThrow('timeout'); expect(mocks.fetch).toHaveBeenCalledTimes(1);
  });
  it('blocks duplicate concurrent creation before another key is generated', async () => {
    query(null); query(row); const pending = deferred<string>(); mocks.encrypt.mockReturnValue(pending.promise);
    const result = createStellarAccountForUser('owner-a'); await vi.waitFor(() => expect(mocks.encrypt).toHaveBeenCalled());
    await expect(createStellarAccountForUser('owner-a')).rejects.toThrow('already in progress'); pending.resolve('cipher-a'); await result; expect(mocks.random).toHaveBeenCalledTimes(1);
  });
  it('preserves profile identifier and existing wallet on retry', async () => {
    query({ id: 'owner-a', user_account_id: 'ALF-EXISTING' }); query(row);
    vi.spyOn(AbstractAccountService, 'getAccount').mockResolvedValue({ accountId: 'ALF-EXISTING', balance: 0, currency: 'USD', createdAt: '', status: 'active' });
    await expect(AbstractAccountService.createAccount('owner-a')).resolves.toMatchObject({ accountId: 'ALF-EXISTING' });
    expect(mocks.generate).not.toHaveBeenCalled(); expect(mocks.fetch).not.toHaveBeenCalled(); expect(mocks.from).toHaveBeenCalledTimes(2);
  });
  it('checks owner-filtered profile update result instead of reporting success', async () => {
    query({ id: 'owner-a', user_account_id: null }); query(row); const update = query(null, { message: 'denied' });
    const read = vi.spyOn(AbstractAccountService, 'getAccount');
    await expect(AbstractAccountService.createAccount('owner-a')).rejects.toThrow('profile update');
    expect(update.eq).toHaveBeenCalledWith('id', 'owner-a'); expect(update.is).toHaveBeenCalledWith('user_account_id', null);
    expect(update.setHeader).toHaveBeenCalledWith('Authorization', 'Bearer token-a'); expect(read).not.toHaveBeenCalled();
  });
  it('does not return late account result after originating scope closes', async () => {
    query({ id: 'owner-a', user_account_id: 'ALF-EXISTING' }); query(row);
    const pending = deferred<Awaited<ReturnType<typeof AbstractAccountService.getAccount>>>(); const read = vi.spyOn(AbstractAccountService, 'getAccount').mockReturnValue(pending.promise);
    let active = true; const result = AbstractAccountService.createAccount('owner-a', () => active);
    await vi.waitFor(() => expect(read).toHaveBeenCalled()); active = false; pending.resolve({ accountId: 'ALF-EXISTING', balance: 0, currency: 'USD', createdAt: '', status: 'active' });
    await expect(result).rejects.toThrow('session changed'); expect(mocks.listeners.size).toBe(0);
  });
  it('updates only the captured owner profile and returns verified account details', async () => {
    query({ id: 'owner-a', user_account_id: null }); query(row);
    const update = query({ id: 'owner-a', user_account_id: 'ALF-NEW' });
    vi.spyOn(AbstractAccountService, 'getAccount').mockResolvedValue({ accountId: 'ALF-NEW', balance: 0, currency: 'USD', createdAt: '', status: 'active' });
    await expect(AbstractAccountService.createAccount('owner-a')).resolves.toMatchObject({ accountId: 'ALF-NEW', balance: 0 });
    expect(update.update).toHaveBeenCalledWith({ user_account_id: 'ALF-NEW' });
    expect(update.eq).toHaveBeenCalledWith('id', 'owner-a');
  });
  it('stops before profile mutation when the original view unmounts during funding', async () => {
    query({ id: 'owner-a', user_account_id: null }); query(null); query(row);
    const pending = deferred<{ok: boolean}>(); mocks.fetch.mockReturnValue(pending.promise);
    let active = true; const result = AbstractAccountService.createAccount('owner-a', () => active);
    await vi.waitFor(() => expect(mocks.fetch).toHaveBeenCalled()); active = false; pending.resolve({ ok: true });
    await expect(result).rejects.toThrow(); expect(mocks.from).toHaveBeenCalledTimes(3); expect(mocks.generate).not.toHaveBeenCalled();
  });
  it('rejects a late profile write completion after account switch', async () => {
    query({ id: 'owner-a', user_account_id: null }); query(row);
    const update = query(null); const pending = deferred<{data: {id: string; user_account_id: string}; error: null}>(); update.single.mockReturnValue(pending.promise);
    const read = vi.spyOn(AbstractAccountService, 'getAccount'); const result = AbstractAccountService.createAccount('owner-a');
    await vi.waitFor(() => expect(update.single).toHaveBeenCalled()); changeOwner(); pending.resolve({ data: { id: 'owner-a', user_account_id: 'ALF-NEW' }, error: null });
    await expect(result).rejects.toThrow(); expect(read).not.toHaveBeenCalled();
  });
  it('rejects foreign returned wallet before any funding', async () => {
    query(null); query({ ...row, user_id: 'owner-b' });
    await expect(createStellarAccountForUser('owner-a')).rejects.toThrow('persistence'); expect(mocks.fetch).not.toHaveBeenCalled();
  });
});
