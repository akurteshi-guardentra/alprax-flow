import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ getUser: vi.fn(), from: vi.fn(), invoke: vi.fn(() => { throw new Error('Recipient creation forbidden'); }), insert: vi.fn(() => { throw new Error('Recipient creation forbidden'); }) }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { auth: { getUser: mocks.getUser }, from: mocks.from, functions: { invoke: mocks.invoke } } }));
vi.mock('@supabase/supabase-js', () => { throw new Error('Real SDK forbidden'); });
import { AbstractRecipientService } from '@/services/recipient/AbstractRecipientService';

const owner = 'fixture-owner';
const row = { id: 'fixture-recipient', recipient_name: 'Fixture', recipient_email: 'fixture@example.invalid', recipient_phone: null, recipient_identifier_type: 'email', country: 'US', created_at: '2026-01-01T00:00:00Z', stellar_address: 'synthetic-hidden-address', user_id: owner };
function query() {
  const chain = { select: vi.fn(), eq: vi.fn(), order: vi.fn(), single: vi.fn(), delete: vi.fn(), insert: mocks.insert };
  chain.select.mockReturnValue(chain); chain.eq.mockReturnValue(chain); chain.delete.mockReturnValue(chain);
  mocks.from.mockReturnValue(chain); return chain;
}
beforeEach(() => {
  vi.clearAllMocks(); mocks.getUser.mockResolvedValue({ data: { user: { id: owner } }, error: null });
  mocks.from.mockImplementation(() => { throw new Error('Unexpected table access'); });
  vi.stubGlobal('fetch', vi.fn(() => { throw new Error('Network forbidden'); }));
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  expect(mocks.invoke).not.toHaveBeenCalled(); expect(mocks.insert).not.toHaveBeenCalled(); expect(fetch).not.toHaveBeenCalled();
  vi.restoreAllMocks(); vi.unstubAllGlobals();
});

// Current projection contracts only. Returned-error conflation, stale-owner lifecycle,
// and recipient creation safety require separate service repairs, not assertions here.
describe('isolated recipient service read contracts', () => {
  it('reads only the verified owner and projects email/phone fields without internal addresses', async () => {
    const chain = query();
    chain.order.mockResolvedValue({ data: [row, { ...row, id: 'phone-recipient', recipient_email: null, recipient_phone: '+15550000000', recipient_identifier_type: 'phone' }, { ...row, id: 'empty-recipient', recipient_email: null, recipient_phone: null, recipient_identifier_type: null }], error: null });
    const result = await AbstractRecipientService.getRecipients();
    expect(mocks.from).toHaveBeenCalledExactlyOnceWith('favorite_recipients'); expect(chain.eq).toHaveBeenCalledExactlyOnceWith('user_id', owner); expect(chain.order).toHaveBeenCalledExactlyOnceWith('recipient_name');
    expect(result).toEqual([
      { id: row.id, name: row.recipient_name, identifier: row.recipient_email, identifierType: 'email', country: 'US', createdAt: row.created_at },
      { id: 'phone-recipient', name: row.recipient_name, identifier: '+15550000000', identifierType: 'phone', country: 'US', createdAt: row.created_at },
      { id: 'empty-recipient', name: row.recipient_name, identifier: '', identifierType: 'email', country: 'US', createdAt: row.created_at },
    ]);
  });
  it('returns empty for a clean empty read', async () => {
    const chain = query(); chain.order.mockResolvedValue({ data: [], error: null });
    expect(await AbstractRecipientService.getRecipients()).toEqual([]);
  });
  it('does not query when there is no authenticated owner', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: null }, error: null });
    expect(await AbstractRecipientService.getRecipients()).toEqual([]); expect(mocks.from).not.toHaveBeenCalled();
  });
  it('contains a rejected read without returning records', async () => {
    const chain = query(); chain.order.mockRejectedValue(new Error('Synthetic read failure'));
    expect(await AbstractRecipientService.getRecipients()).toEqual([]);
  });
});
describe('isolated recipient removal contract', () => {
  it.each([null, { message: 'Synthetic deletion failure' }])('reports deletion result %j with both recipient and owner filters', async error => {
    const chain = query(); chain.eq.mockReturnValueOnce(chain).mockResolvedValueOnce({ error });
    expect(await AbstractRecipientService.removeRecipient(row.id)).toBe(error === null);
    expect(mocks.from).toHaveBeenCalledExactlyOnceWith('favorite_recipients'); expect(chain.delete).toHaveBeenCalledOnce();
    expect(chain.eq.mock.calls).toEqual([['id', row.id], ['user_id', owner]]);
  });
  it('does not delete without an owner', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: null }, error: null });
    expect(await AbstractRecipientService.removeRecipient(row.id)).toBe(false); expect(mocks.from).not.toHaveBeenCalled();
  });
});
describe('isolated internal address lookup contract', () => {
  it('requests only the selected recipient belonging to the owner', async () => {
    const chain = query(); chain.single.mockResolvedValue({ data: { stellar_address: row.stellar_address }, error: null });
    expect(await AbstractRecipientService.getRecipientStellarAddress(row.id)).toBe(row.stellar_address);
    expect(chain.select).toHaveBeenCalledExactlyOnceWith('stellar_address');
    expect(chain.eq.mock.calls).toEqual([['id', row.id], ['user_id', owner]]);
  });
  it('returns null for a clean missing recipient', async () => {
    const chain = query(); chain.single.mockResolvedValue({ data: null, error: null });
    expect(await AbstractRecipientService.getRecipientStellarAddress(row.id)).toBeNull();
  });
  it('contains rejected lookup without an address', async () => {
    const chain = query(); chain.single.mockRejectedValue(new Error('Synthetic lookup failure'));
    expect(await AbstractRecipientService.getRecipientStellarAddress(row.id)).toBeNull();
  });
  it('does not query without an owner', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: null }, error: null });
    expect(await AbstractRecipientService.getRecipientStellarAddress(row.id)).toBeNull(); expect(mocks.from).not.toHaveBeenCalled();
  });
});
