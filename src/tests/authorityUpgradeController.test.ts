import { describe, expect, it, vi } from 'vitest';
import { createAuthorityUpgradeController } from '@/lib/auth/authority-upgrade-controller';
import type { AuthorityRecord, AuthorityLease, ReadyAuthorityIdentity } from '@/lib/auth/session-authority-store';
import type { UpgradeSession } from '@/lib/auth/auth-transition';
const origin = (): UpgradeSession => ({ ownerId: 'A', sessionId: 'session-A', accessToken: 'synthetic-access', refreshToken: 'synthetic-refresh', assurance: 'aal1' });
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { promise, resolve }; }
async function tick() { for (let i = 0; i < 12; i++) await Promise.resolve(); }
// Pure injected model, not IndexedDB or SDK/external authentication evidence.
function fixture() {
  let record: AuthorityRecord = { epoch: 'db', generation: 1, phase: 'ready', nonce: null, session: origin() };
  const store = {
    read: vi.fn(async () => structuredClone(record)),
    beginFrom: vi.fn(async (expected: ReadyAuthorityIdentity): Promise<AuthorityLease | null> => {
      if (record.phase !== 'ready' || record.epoch !== expected.epoch || record.generation !== expected.generation || record.session?.ownerId !== expected.ownerId || record.session.sessionId !== expected.sessionId) return null;
      record = { epoch: record.epoch, generation: record.generation + 1, phase: 'pending', nonce: 'nonce', session: null };
      return { epoch: record.epoch, generation: record.generation, nonce: 'nonce' };
    }),
    publish: vi.fn(async (lease: AuthorityLease, session: unknown) => {
      if (record.phase !== 'pending' || record.epoch !== lease.epoch || record.generation !== lease.generation || record.nonce !== lease.nonce) return false;
      // This fixture receives only the controller's validated UpgradeSession.
      record = { ...record, phase: 'ready', nonce: null, session: session as UpgradeSession }; return true;
    }),
    invalidate: vi.fn(async () => { record = { ...record, generation: record.generation + 1, phase: 'empty', nonce: null, session: null }; }), close: vi.fn(),
  };
  const client = { initialize: vi.fn(async () => {}), verifyChallenge: vi.fn(async () => ({ raw: 'not-trusted' })), dispose: vi.fn() };
  const dependencies = { createClient: vi.fn(() => client), verifyResult: vi.fn(async (): Promise<unknown> => ({ ...origin(), assurance: 'aal2' })) };
  const controller = createAuthorityUpgradeController(store, dependencies);
  return { store, client, dependencies, controller, get record() { return record; }, replace(next: AuthorityRecord) { record = next; } };
}
describe('unwired authority upgrade controller', () => {
  it('two controllers sharing authority admit only one concurrent upgrade', async () => {
    const f = fixture();
    const otherFactory = vi.fn(() => f.client);
    const other = createAuthorityUpgradeController(f.store, { ...f.dependencies, createClient: otherFactory });
    const results = await Promise.all([f.controller.upgrade('factor', 'code'), other.upgrade('factor', 'code')]);
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(f.dependencies.createClient.mock.calls.length + otherFactory.mock.calls.length).toBe(1);
    expect(f.store.publish).toHaveBeenCalledOnce();
    f.controller.close(); other.close();
  });
  it('logout from a second controller blocks an in-flight upgrade publication', async () => {
    const f = fixture(); const wait = deferred<unknown>();
    f.dependencies.verifyResult.mockReturnValue(wait.promise);
    const other = createAuthorityUpgradeController(f.store, f.dependencies);
    const pending = f.controller.upgrade('factor', 'code'); await tick();
    expect(f.client.verifyChallenge).toHaveBeenCalledOnce();
    expect(await other.logout()).toBe(true);
    wait.resolve({ ...origin(), assurance: 'aal2' });
    expect(await pending).toBe(false); expect(f.record.phase).toBe('empty');
    expect(f.client.dispose).toHaveBeenCalledOnce();
    f.controller.close(); other.close();
  });
  it('uses private captured identity, independent verification and one-use publication', async () => {
    const f = fixture(); expect(await f.controller.upgrade('factor', '123456')).toBe(true);
    expect(f.dependencies.createClient).toHaveBeenCalledWith(origin()); expect(f.dependencies.verifyResult).toHaveBeenCalledWith({ raw: 'not-trusted' });
    expect(f.client.dispose).toHaveBeenCalledOnce(); expect(f.record.session?.assurance).toBe('aal2');
    expect(Object.keys(f.controller)).toEqual(['upgrade', 'logout', 'close']);
  });
  it('does not create a client when initiation loses to another owner', async () => {
    const f = fixture(); f.store.beginFrom.mockResolvedValue(null);
    expect(await f.controller.upgrade('factor', 'code')).toBe(false); expect(f.dependencies.createClient).not.toHaveBeenCalled();
  });
  it('serializes overlapping local attempts until the old operation drains', async () => {
    const f = fixture(); const wait = deferred<void>(); f.client.initialize.mockReturnValue(wait.promise);
    const first = f.controller.upgrade('factor', 'code'); await tick(); expect(await f.controller.upgrade('other', 'other')).toBe(false);
    wait.resolve(); expect(await first).toBe(true); expect(f.dependencies.createClient).toHaveBeenCalledOnce();
  });
  it.each(['owner', 'session', 'assurance', 'unverified'] as const)('rejects %s mismatch without restoring the old ready session', async kind => {
    const f = fixture(); const result = { ...origin(), assurance: 'aal2' };
    if (kind === 'owner') result.ownerId = 'B'; if (kind === 'session') result.sessionId = 'different'; if (kind === 'assurance') result.assurance = 'aal1';
    f.dependencies.verifyResult.mockResolvedValue(kind === 'unverified' ? { raw: true } : result);
    expect(await f.controller.upgrade('factor', 'code')).toBe(false); expect(f.record.phase).toBe('pending'); expect(f.record.session).toBeNull(); expect(f.store.publish).not.toHaveBeenCalled(); expect(f.client.dispose).toHaveBeenCalledOnce();
  });
  it.each(['initialize', 'challenge', 'verify'] as const)('disposes once on %s failure without leaking errors', async phase => {
    const f = fixture(); const error = new Error('sensitive synthetic error');
    if (phase === 'initialize') f.client.initialize.mockRejectedValue(error); if (phase === 'challenge') f.client.verifyChallenge.mockRejectedValue(error); if (phase === 'verify') f.dependencies.verifyResult.mockRejectedValue(error);
    expect(await f.controller.upgrade('factor', 'code')).toBe(false); expect(f.client.dispose).toHaveBeenCalledOnce(); expect(f.store.publish).not.toHaveBeenCalled();
  });
  it('factory failure leaves pending authority, never resurrecting the old session', async () => {
    const f = fixture(); f.dependencies.createClient.mockImplementation(() => { throw new Error('factory'); });
    expect(await f.controller.upgrade('factor', 'code')).toBe(false); expect(f.record.phase).toBe('pending'); expect(f.store.publish).not.toHaveBeenCalled();
  });
  it('logout invalidates pending work and persists an empty tombstone', async () => {
    const f = fixture(); const wait = deferred<unknown>(); f.dependencies.verifyResult.mockReturnValue(wait.promise);
    const pending = f.controller.upgrade('factor', 'code'); await tick(); expect(await f.controller.logout()).toBe(true);
    wait.resolve({ ...origin(), assurance: 'aal2' }); expect(await pending).toBe(false);
    expect(f.record.phase).toBe('empty'); expect(f.store.publish).not.toHaveBeenCalled(); expect(f.client.dispose).toHaveBeenCalledOnce();
  });
  it('close while initialization waits suppresses later calls without claiming logout', async () => {
    const f = fixture(); const wait = deferred<void>(); f.client.initialize.mockReturnValue(wait.promise);
    const pending = f.controller.upgrade('factor', 'code'); await tick(); f.controller.close(); wait.resolve();
    expect(await pending).toBe(false); expect(f.client.verifyChallenge).not.toHaveBeenCalled(); expect(f.store.invalidate).not.toHaveBeenCalled(); expect(f.store.close).toHaveBeenCalledOnce(); expect(f.client.dispose).toHaveBeenCalledOnce();
  });
  it('disposal reentry cannot publish after a newer logout', async () => {
    const f = fixture(); f.client.dispose.mockImplementation(() => { void f.controller.logout(); });
    expect(await f.controller.upgrade('factor', 'code')).toBe(false); expect(f.store.publish).not.toHaveBeenCalled(); expect(f.record.phase).toBe('empty'); expect(f.client.dispose).toHaveBeenCalledOnce();
  });
  it('rejects a stale publication and same-owner ABA generation changes', async () => {
    const f = fixture(); const wait = deferred<unknown>(); f.dependencies.verifyResult.mockReturnValue(wait.promise);
    const pending = f.controller.upgrade('factor', 'code'); await tick(); f.replace({ epoch: 'db', generation: 99, phase: 'ready', nonce: null, session: origin() });
    wait.resolve({ ...origin(), assurance: 'aal2' }); expect(await pending).toBe(false); expect(f.record.generation).toBe(99);
  });
  it('does not report success when a newer record wins before the final read', async () => {
    const f = fixture(); f.store.read.mockResolvedValueOnce(f.record).mockResolvedValueOnce({ ...f.record, generation: 88 });
    expect(await f.controller.upgrade('factor', 'code')).toBe(false);
  });
  it('rejects reuse of an already disposed SDK client', async () => {
    const f = fixture(); expect(await f.controller.upgrade('factor', 'code')).toBe(true); expect(await f.controller.upgrade('factor', 'code')).toBe(false); expect(f.client.dispose).toHaveBeenCalledOnce();
  });
  it('does not begin after logout supersedes an awaited origin read', async () => {
    const f = fixture(); const before = f.record; const wait = deferred<AuthorityRecord>(); f.store.read.mockReturnValueOnce(wait.promise);
    const pending = f.controller.upgrade('factor', 'code'); await f.controller.logout(); wait.resolve(before);
    expect(await pending).toBe(false); expect(f.store.beginFrom).not.toHaveBeenCalled(); expect(f.record.phase).toBe('empty');
  });
  it('factory reentrant close still disposes the returned new client once', async () => {
    const f = fixture(); f.dependencies.createClient.mockImplementation(() => { f.controller.close(); return f.client; });
    expect(await f.controller.upgrade('factor', 'code')).toBe(false); expect(f.client.initialize).not.toHaveBeenCalled(); expect(f.client.dispose).toHaveBeenCalledOnce();
  });
  it('descriptor reentry cannot publish after logout', async () => {
    const f = fixture(); const verified = new Proxy({ ...origin(), assurance: 'aal2' }, { ownKeys(target) { void f.controller.logout(); return Reflect.ownKeys(target); } });
    f.dependencies.verifyResult.mockResolvedValue(verified);
    expect(await f.controller.upgrade('factor', 'code')).toBe(false); expect(f.store.publish).not.toHaveBeenCalled(); expect(f.client.dispose).toHaveBeenCalledOnce();
  });
  it('disposal failure closes the controller and prevents publication', async () => {
    const f = fixture(); f.client.dispose.mockImplementation(() => { throw new Error('dispose'); });
    expect(await f.controller.upgrade('factor', 'code')).toBe(false); expect(await f.controller.upgrade('factor', 'code')).toBe(false); expect(f.store.publish).not.toHaveBeenCalled(); expect(f.store.close).toHaveBeenCalledOnce(); expect(f.client.dispose).toHaveBeenCalledOnce();
  });
  it('does not report logout success when durable invalidation fails', async () => {
    const f = fixture(); f.store.invalidate.mockRejectedValue(new Error('write failed'));
    expect(await f.controller.logout()).toBe(false); expect(await f.controller.upgrade('factor', 'code')).toBe(false);
    expect(f.store.read).not.toHaveBeenCalled(); expect(f.dependencies.createClient).not.toHaveBeenCalled(); expect(f.store.close).toHaveBeenCalledOnce();
  });
  it('contains both client and store cleanup errors after failed initialization', async () => {
    const f = fixture(); f.client.initialize.mockRejectedValue(new Error('initialize')); f.client.dispose.mockImplementation(() => { throw new Error('dispose'); }); f.store.close.mockImplementation(() => { throw new Error('close'); });
    expect(await f.controller.upgrade('factor', 'code')).toBe(false); expect(await f.controller.upgrade('factor', 'code')).toBe(false); expect(f.client.dispose).toHaveBeenCalledOnce();
  });
  it('contains store close errors on direct disposal and failed logout', async () => {
    const f = fixture(); f.store.close.mockImplementation(() => { throw new Error('close'); }); expect(() => f.controller.close()).not.toThrow();
    const other = fixture(); other.store.close.mockImplementation(() => { throw new Error('close'); }); other.store.invalidate.mockRejectedValue(new Error('invalidate')); expect(await other.controller.logout()).toBe(false);
  });
  it('suppresses a publication result after local logout even if the injected operation returns true', async () => {
    const f = fixture(); const wait = deferred<boolean>(); f.store.publish.mockReturnValue(wait.promise);
    const pending = f.controller.upgrade('factor', 'code'); await tick(); expect(f.store.publish).toHaveBeenCalledOnce();
    expect(await f.controller.logout()).toBe(true); wait.resolve(true); expect(await pending).toBe(false); expect(f.record.phase).toBe('empty');
  });
});
