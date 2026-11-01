import { describe, expect, it, vi } from 'vitest';
import { createIsolatedUpgradeLifecycle, type UpgradeSession } from '@/lib/auth/auth-transition';
const origin = (ownerId = 'A', sessionId = 'session-A'): UpgradeSession => ({ ownerId, sessionId, accessToken: 'synthetic-access', refreshToken: 'synthetic-refresh', assurance: 'aal1' });
const upgraded = (ownerId = 'A', sessionId = 'session-A'): UpgradeSession => ({ ...origin(ownerId, sessionId), accessToken: 'synthetic-upgraded', assurance: 'aal2' });
function deferred<T>() { let resolve!: (value: T) => void; let reject!: (error: unknown) => void; const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; }
function fixture() {
  const client = { initialize: vi.fn().mockResolvedValue(undefined), verifyChallenge: vi.fn().mockResolvedValue({ untrusted: true }), dispose: vi.fn() };
  const dependencies = { createClient: vi.fn((_origin: Readonly<UpgradeSession>) => client), verifyResult: vi.fn().mockResolvedValue(upgraded()) };
  const lifecycle = createIsolatedUpgradeLifecycle(dependencies); lifecycle.replaceVerifiedOrigin(origin());
  return { client, dependencies, lifecycle, lease: lifecycle.acquire() };
}
const tick = async () => { await Promise.resolve(); await Promise.resolve(); };

describe('isolated MFA upgrade lifetime candidate, no SDK publication', () => {
  it('copies originating capability, verifies raw response separately, and adopts only sanitized snapshot', async () => {
    const { lifecycle, lease, client, dependencies } = fixture();
    expect(await lease.upgrade('factor-A', 'synthetic-code')).toBe(true);
    expect(dependencies.createClient).toHaveBeenCalledWith(origin()); expect(Object.isFrozen(dependencies.createClient.mock.calls[0][0])).toBe(true);
    expect(client.verifyChallenge).toHaveBeenCalledExactlyOnceWith('factor-A', 'synthetic-code'); expect(dependencies.verifyResult).toHaveBeenCalledExactlyOnceWith({ untrusted: true });
    expect(lifecycle.getSnapshot()).toMatchObject({ ownerId: 'A', sessionId: 'session-A', assurance: 'aal2', status: 'ready' });
    expect(JSON.stringify(lifecycle.getSnapshot())).not.toContain('synthetic'); expect(client.dispose).toHaveBeenCalledOnce();
    expect(await lease.upgrade('factor-A', 'synthetic-code')).toBe(false);
  });
  it('never accepts a raw success flag without verified AAL2 session evidence', async () => {
    const { lease, dependencies, client, lifecycle } = fixture(); dependencies.verifyResult.mockResolvedValue({ verified: true });
    expect(await lease.upgrade('factor', 'code')).toBe(false); expect(lifecycle.getSnapshot().assurance).toBe('aal1'); expect(client.dispose).toHaveBeenCalledOnce();
  });
  it.each([upgraded('B'), upgraded('A', 'session-B'), origin(), null])('rejects mismatched/insufficient verification', async result => {
    const { lease, dependencies, lifecycle, client } = fixture(); dependencies.verifyResult.mockResolvedValue(result);
    expect(await lease.upgrade('factor', 'code')).toBe(false); expect(lifecycle.getSnapshot()).toMatchObject({ status: 'failed', ownerId: 'A', assurance: 'aal1' }); expect(client.dispose).toHaveBeenCalledOnce();
  });
  it.each(['initialize', 'verifyChallenge', 'verifyResult'] as const)('rejects late %s after owner ABA', async phase => {
    const { lifecycle, lease, client, dependencies } = fixture(); const wait = deferred<unknown>();
    if (phase === 'verifyResult') dependencies.verifyResult.mockReturnValue(wait.promise); else client[phase].mockReturnValue(wait.promise);
    const pending = lease.upgrade('factor', 'code'); await tick();
    lifecycle.replaceVerifiedOrigin(origin('B', 'session-B')); lifecycle.replaceVerifiedOrigin(origin());
    expect(client.dispose).toHaveBeenCalledOnce();
    wait.resolve(phase === 'verifyResult' ? upgraded() : { untrusted: true }); expect(await pending).toBe(false);
    expect(lifecycle.getSnapshot()).toMatchObject({ ownerId: 'A', assurance: 'aal1' }); expect(client.dispose).toHaveBeenCalledOnce();
    if (phase === 'initialize') expect(client.verifyChallenge).not.toHaveBeenCalled();
    if (phase !== 'verifyResult') expect(dependencies.verifyResult).not.toHaveBeenCalled();
  });
  it.each(['logout', 'refresh', 'release', 'dispose'])('invalidates in-flight upgrade on %s', async transition => {
    const { lifecycle, lease, client, dependencies } = fixture(); const wait = deferred<unknown>(); client.verifyChallenge.mockReturnValue(wait.promise);
    const pending = lease.upgrade('factor', 'code'); await tick();
    if (transition === 'logout') lifecycle.replaceVerifiedOrigin(null);
    if (transition === 'refresh') lifecycle.replaceVerifiedOrigin(origin());
    if (transition === 'release') lease.release();
    if (transition === 'dispose') lifecycle.dispose();
    wait.resolve({ untrusted: true }); expect(await pending).toBe(false); expect(dependencies.verifyResult).not.toHaveBeenCalled(); expect(client.dispose).toHaveBeenCalledOnce();
    expect(await lease.upgrade('factor', 'code')).toBe(false);
    expect(lifecycle.getSnapshot().status).not.toBe('upgrading');
  });
  it('singleflights repeated/acquired leases until the old operation settles', async () => {
    const { lifecycle, lease, client, dependencies } = fixture(); const wait = deferred<unknown>(); client.verifyChallenge.mockReturnValue(wait.promise);
    const first = lease.upgrade('factor', 'code'); await tick();
    expect(await lease.upgrade('factor', 'code')).toBe(false); lease.release(); const next = lifecycle.acquire();
    expect(await next.upgrade('factor', 'code')).toBe(false); expect(dependencies.createClient).toHaveBeenCalledOnce();
    wait.resolve({}); expect(await first).toBe(false);
    const replacement = { initialize: vi.fn().mockResolvedValue(undefined), verifyChallenge: vi.fn().mockResolvedValue({}), dispose: vi.fn() };
    dependencies.createClient.mockReturnValue(replacement); expect(await next.upgrade('factor', 'code')).toBe(true); expect(replacement.dispose).toHaveBeenCalledOnce();
  });
  it('rejects a lease released before use and supports a fresh StrictMode-like lease', async () => {
    const { lifecycle, lease, dependencies } = fixture(); lease.release(); expect(await lease.upgrade('factor', 'code')).toBe(false); expect(dependencies.createClient).not.toHaveBeenCalled();
    expect(await lifecycle.acquire().upgrade('factor', 'code')).toBe(true);
  });
  it.each(['factory', 'initialize', 'verifyChallenge', 'verifyResult'])('sanitizes %s failure and disposes once where constructed', async phase => {
    const { lease, client, dependencies, lifecycle } = fixture(); const error = new Error('private token details');
    if (phase === 'factory') dependencies.createClient.mockImplementation(() => { throw error; });
    if (phase === 'initialize') client.initialize.mockRejectedValue(error);
    if (phase === 'verifyChallenge') client.verifyChallenge.mockRejectedValue(error);
    if (phase === 'verifyResult') dependencies.verifyResult.mockRejectedValue(error);
    expect(await lease.upgrade('factor', 'code')).toBe(false); expect(JSON.stringify(lifecycle.getSnapshot())).not.toContain('private');
    expect(client.dispose).toHaveBeenCalledTimes(phase === 'factory' ? 0 : 1);
  });
  it('fails closed if isolated client disposal fails', async () => {
    const { lifecycle, lease, client } = fixture(); client.dispose.mockImplementation(() => { throw new Error('private cleanup failure'); });
    expect(await lease.upgrade('factor', 'code')).toBe(false); expect(lifecycle.getSnapshot()).toMatchObject({ status: 'unavailable', ownerId: null });
    lifecycle.replaceVerifiedOrigin(origin()); expect(await lifecycle.acquire().upgrade('factor', 'code')).toBe(false); expect(client.dispose).toHaveBeenCalledOnce();
  });
  it('does not reuse a disposed client', async () => {
    const { lifecycle, lease, client } = fixture(); expect(await lease.upgrade('factor', 'code')).toBe(true); lifecycle.replaceVerifiedOrigin(origin());
    expect(await lifecycle.acquire().upgrade('factor', 'code')).toBe(false); expect(client.dispose).toHaveBeenCalledOnce();
  });
  it('copies caller-mutated origin and upgraded result, omitting credential snapshots', async () => {
    const { lifecycle, dependencies } = fixture(); const input = { ...origin() }; const result = { ...upgraded() }; dependencies.verifyResult.mockResolvedValue(result);
    lifecycle.replaceVerifiedOrigin(input); input.ownerId = 'B'; input.accessToken = 'changed';
    expect(await lifecycle.acquire().upgrade('factor', 'code')).toBe(true); result.ownerId = 'B'; result.accessToken = 'changed';
    expect(dependencies.createClient).toHaveBeenCalledWith(origin()); expect(lifecycle.getSnapshot().ownerId).toBe('A'); expect(Object.isFrozen(lifecycle.getSnapshot())).toBe(true);
  });
  it('does not overwrite a newer transition emitted synchronously during disposal', async () => {
    const { lifecycle, lease, client } = fixture(); const wait = deferred<unknown>(); client.verifyChallenge.mockReturnValue(wait.promise);
    const pending = lease.upgrade('factor', 'code'); await tick();
    client.dispose.mockImplementation(() => { lifecycle.replaceVerifiedOrigin(origin('newer-B', 'session-B')); });
    lifecycle.replaceVerifiedOrigin(origin('outer-A', 'session-outer'));
    expect(lifecycle.getSnapshot()).toMatchObject({ ownerId: 'newer-B', sessionId: 'session-B', assurance: 'aal1' });
    wait.resolve({}); expect(await pending).toBe(false); expect(client.dispose).toHaveBeenCalledOnce();
    expect(lifecycle.getSnapshot().ownerId).toBe('newer-B');
  });
  it('does not overwrite a newer transition emitted by input descriptor inspection', () => {
    const { lifecycle } = fixture(); let fired = false;
    const input = new Proxy(origin('outer-A', 'session-outer'), {
      ownKeys(target) {
        if (!fired) { fired = true; lifecycle.replaceVerifiedOrigin(origin('newer-B', 'session-B')); }
        return Reflect.ownKeys(target);
      },
    });
    lifecycle.replaceVerifiedOrigin(input);
    expect(lifecycle.getSnapshot()).toMatchObject({ ownerId: 'newer-B', sessionId: 'session-B', status: 'ready' });
  });
  it('rejects missing origin/invalid inputs without constructing a client', async () => {
    const { lifecycle, dependencies } = fixture(); lifecycle.replaceVerifiedOrigin({ verified: true });
    expect(await lifecycle.acquire().upgrade('factor', 'code')).toBe(false); lifecycle.replaceVerifiedOrigin(origin());
    expect(await lifecycle.acquire().upgrade('', 'code')).toBe(false); expect(dependencies.createClient).not.toHaveBeenCalled();
  });
});
