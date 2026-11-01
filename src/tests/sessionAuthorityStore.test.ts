import { afterEach, describe, expect, it, vi } from 'vitest';
import { createSessionAuthorityStore, type AuthorityRecord } from '@/lib/auth/session-authority-store';
const epoch = 'epoch-fixture';
const empty = (): AuthorityRecord => ({ epoch, generation: 0, phase: 'empty', nonce: null, session: null });
const session = () => ({ ownerId: 'A', sessionId: 'session-A', accessToken: 'synthetic-access', refreshToken: 'synthetic-refresh', assurance: 'aal2' as const });
const stores: ReturnType<typeof createSessionAuthorityStore>[] = [];
// Controlled event fixture tests lifetime/commit timing, NOT actual IDB serialization.
// Real-browser transaction evidence is a separate required stage.
function fixture(mode: 'success' | 'blocked' | 'error' | 'pending' = 'success', timeoutMs = 10000) {
  let record: AuthorityRecord = empty(); let nonce = 0;
  const transactions: ReturnType<typeof makeTransaction>[] = [];
  function makeTransaction() {
    let staged: AuthorityRecord | undefined; let stopped = false;
    const request = { result: undefined as unknown, onsuccess: null as null | (() => void), onerror: null as null | (() => void) };
    const tx = {
      oncomplete: null as null | (() => void), onabort: null as null | (() => void), onerror: null as null | (() => void),
      abort: vi.fn(() => { stopped = true; tx.onabort?.(); }),
      objectStore: () => ({
        get: () => { queueMicrotask(() => { if (!stopped) { request.result = structuredClone(record); request.onsuccess?.(); } }); return request; },
        put: vi.fn((value: AuthorityRecord) => { staged = structuredClone(value); }),
      }),
      complete() { if (!stopped) { if (staged) record = staged; tx.oncomplete?.(); } },
      fail() { stopped = true; tx.onabort?.(); },
    };
    return tx;
  }
  const db = { close: vi.fn(), onversionchange: null as null | (() => void), onclose: null as null | (() => void), transaction: vi.fn(() => { const tx = makeTransaction(); transactions.push(tx); return tx; }) };
  const request = { result: db, onsuccess: null as null | (() => void), onerror: null as null | (() => void), onblocked: null as null | (() => void), onupgradeneeded: null as null | (() => void) };
  const factory = { open: vi.fn(() => { queueMicrotask(() => { if (mode === 'success') request.onsuccess?.(); if (mode === 'blocked') request.onblocked?.(); if (mode === 'error') request.onerror?.(); }); return request; }) };
  // Structural casts model the deliberately small event surface; never production data.
  const store = createSessionAuthorityStore({ databaseName: 'alprax-auth-fixture', indexedDB: factory as unknown as IDBFactory, timeoutMs, nonce: () => `nonce-${++nonce}` }); stores.push(store);
  return { store, db, request, transactions, factory, get record() { return record; }, setRecord(value: AuthorityRecord) { record = value; } };
}
async function tick() { for (let i = 0; i < 6; i++) await Promise.resolve(); }
afterEach(() => { stores.splice(0).forEach(store => store.close()); vi.useRealTimers(); });

describe('authority candidate event/shape boundaries only', () => {
  it('conditionally starts from copied ready identity only at transaction commit', async () => {
    const f = fixture(); f.setRecord({ ...empty(), generation: 8, phase: 'ready', session: session() });
    const expected = { epoch, generation: 8, ownerId: 'A', sessionId: 'session-A' };
    const pending = f.store.beginFrom(expected); expected.ownerId = 'B'; await tick();
    expect(f.record.phase).toBe('ready'); f.transactions[0].complete();
    expect(await pending).toEqual({ epoch, generation: 9, nonce: 'nonce-1' }); expect(f.record.session).toBeNull();
  });
  it.each([
    { epoch: 'old', generation: 8, ownerId: 'A', sessionId: 'session-A' },
    { epoch, generation: 7, ownerId: 'A', sessionId: 'session-A' },
    { epoch, generation: 8, ownerId: 'B', sessionId: 'session-A' },
    { epoch, generation: 8, ownerId: 'A', sessionId: 'session-B' },
  ])('denies initiation from stale ready identity', async expected => {
    const f = fixture(); f.setRecord({ ...empty(), generation: 8, phase: 'ready', session: session() });
    const pending = f.store.beginFrom(expected); await tick(); f.transactions[0].complete(); expect(await pending).toBeNull(); expect(f.record.phase).toBe('ready');
  });
  it('cannot initiate from a pending or empty state', async () => {
    const f = fixture(); const pending = f.store.beginFrom({ epoch, generation: 0, ownerId: 'A', sessionId: 'session-A' });
    await tick(); f.transactions[0].complete(); expect(await pending).toBeNull(); expect(f.record).toEqual(empty());
  });
  it('does not resolve or expose a write on request success; commits only at transaction completion', async () => {
    const f = fixture(); let resolved = false; const pending = f.store.beginTransition().then(value => { resolved = true; return value; }); await tick();
    expect(resolved).toBe(false); expect(f.record).toEqual(empty());
    f.transactions[0].complete(); const lease = await pending;
    expect(lease).toEqual({ epoch, generation: 1, nonce: 'nonce-1' }); expect(f.record.phase).toBe('pending'); expect(f.record.session).toBeNull();
  });
  it('does not report a successful publication if its transaction aborts', async () => {
    const f = fixture(); f.setRecord({ ...empty(), generation: 1, phase: 'pending', nonce: 'nonce-1' });
    const publication = f.store.publish({ epoch, generation: 1, nonce: 'nonce-1' }, session()); const rejected = expect(publication).rejects.toThrow('Session authority store unavailable');
    await tick(); f.transactions[0].fail(); await rejected; expect(f.record.phase).toBe('pending');
  });
  it.each([{ epoch: 'old-database', generation: 1, nonce: 'nonce-1' }, { epoch, generation: 0, nonce: 'nonce-1' }, { epoch, generation: 1, nonce: 'old-operation' }])('rejects stale epoch/generation/nonce', async lease => {
    const f = fixture(); f.setRecord({ ...empty(), generation: 1, phase: 'pending', nonce: 'nonce-1' });
    const pending = f.store.publish(lease, session()); await tick(); f.transactions[0].complete(); expect(await pending).toBe(false); expect(f.record.phase).toBe('pending');
  });
  it('consumes a publication once and snapshots its inputs before awaiting', async () => {
    const f = fixture(); f.setRecord({ ...empty(), generation: 1, phase: 'pending', nonce: 'nonce-1' });
    const lease = { epoch, generation: 1, nonce: 'nonce-1' }; const input = session(); const first = f.store.publish(lease, input); input.ownerId = 'B'; lease.nonce = 'changed';
    await tick(); f.transactions[0].complete(); expect(await first).toBe(true); expect(f.record.session?.ownerId).toBe('A');
    const second = f.store.publish({ epoch, generation: 1, nonce: 'nonce-1' }, session()); await tick(); f.transactions[1].complete(); expect(await second).toBe(false);
  });
  it('logout creates a durable higher-generation tombstone only on commit', async () => {
    const f = fixture(); f.setRecord({ ...empty(), generation: 4, phase: 'ready', session: session() }); const pending = f.store.invalidate(); await tick();
    expect(f.record.session).not.toBeNull(); f.transactions[0].complete(); await pending; expect(f.record).toEqual({ ...empty(), generation: 5 });
  });
  it('rejects malformed origin without opening the database', () => {
    const f = fixture(); expect(() => f.store.publish({ epoch, generation: 1, nonce: 'n' }, { verified: true })).toThrow('Session authority store unavailable'); expect(f.factory.open).not.toHaveBeenCalled();
  });
  it('fails closed on corrupted persisted records', async () => {
    const f = fixture(); f.setRecord({ ...empty(), generation: Number.NaN }); const pending = f.store.read(); const rejected = expect(pending).rejects.toThrow('Session authority store unavailable'); await tick(); await rejected; expect(f.transactions[0].abort).toHaveBeenCalledOnce();
  });
  it.each(['blocked', 'error'] as const)('rejects %s opening and closes a late connection', async mode => {
    const f = fixture(mode); await expect(f.store.read()).rejects.toThrow('Session authority store unavailable'); f.request.onsuccess?.(); expect(f.db.close).toHaveBeenCalledOnce();
  });
  it('bounds open waits and closes late success', async () => {
    vi.useFakeTimers(); const f = fixture('pending', 10); const pending = f.store.read(); const rejected = expect(pending).rejects.toThrow('Session authority store unavailable');
    await vi.advanceTimersByTimeAsync(10); await rejected; f.request.onsuccess?.(); expect(f.db.close).toHaveBeenCalledOnce(); expect(vi.getTimerCount()).toBe(0);
  });
  it('bounds transaction waits and aborts only its own transaction', async () => {
    vi.useFakeTimers(); const f = fixture('success', 10); const pending = f.store.read(); const rejected = expect(pending).rejects.toThrow('Session authority store unavailable'); await tick();
    await vi.advanceTimersByTimeAsync(10); await rejected; expect(f.transactions[0].abort).toHaveBeenCalledOnce(); expect(vi.getTimerCount()).toBe(0);
  });
  it.each(['versionchange', 'close'] as const)('invalidates pending work on database %s', async event => {
    const f = fixture(); const pending = f.store.read(); const rejected = expect(pending).rejects.toThrow('Session authority store unavailable'); await tick();
    if (event === 'versionchange') f.db.onversionchange?.(); else f.db.onclose?.();
    await rejected; expect(f.transactions[0].abort).toHaveBeenCalledOnce(); expect(f.db.close).toHaveBeenCalledOnce(); await expect(f.store.read()).rejects.toThrow();
  });
  it('explicit close rejects opening and leaves unrelated databases untouched', async () => {
    const f = fixture('pending'); const pending = f.store.read(); const rejected = expect(pending).rejects.toThrow('Session authority store unavailable'); f.store.close(); await rejected;
    f.request.onsuccess?.(); expect(f.db.close).toHaveBeenCalledOnce(); expect(f.factory.open).toHaveBeenCalledExactlyOnceWith('alprax-auth-fixture', 1);
  });
});
