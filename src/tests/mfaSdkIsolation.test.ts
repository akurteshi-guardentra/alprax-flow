// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GoTrueClient } from '@supabase/auth-js';
import { createAuthorityUpgradeController } from '@/lib/auth/authority-upgrade-controller';
import type { AuthorityLease, AuthorityRecord, ReadyAuthorityIdentity } from '@/lib/auth/session-authority-store';
import type { UpgradeSession } from '@/lib/auth/auth-transition';

// Real SDK ordering, synthetic bearer-shaped strings and fake transport only.
// No signature, Auth-service assurance or actual IndexedDB correctness is proved.
const endpoint = 'https://mfa-fixture.invalid/auth/v1'; let sequence = 0;
const ownedFixtures = new Set<() => Promise<void>>();
afterEach(async () => {
  try {
    const results = await Promise.allSettled([...ownedFixtures].map(close => close()));
    expect(results.every(result => result.status === 'fulfilled')).toBe(true);
  } finally { vi.restoreAllMocks(); }
});
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { promise, resolve }; }
async function bounded<T>(promise: Promise<T>) { let timer: ReturnType<typeof setTimeout> | undefined; try { return await Promise.race([promise, new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('Fixture deadline')), 2000); })]); } finally { clearTimeout(timer); } }
function session(owner: string, aal: 'aal1' | 'aal2') {
  const expires_at = Math.floor(Date.now() / 1000) + 3600;
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return { access_token: `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ sub: owner, session_id: `session-${owner}`, aal, exp: expires_at, iat: expires_at - 3600, aud: 'authenticated' })}.c3ludGhldGlj`, refresh_token: `synthetic-refresh-${owner}-${aal}`, expires_at, expires_in: 3600, token_type: 'bearer', user: { id: owner, aud: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' } };
}
const json = (value: unknown) => new Response(JSON.stringify(value), { status: 200, headers: { 'Content-Type': 'application/json' } });
async function fixture(owner: string, verifyResponse?: () => Promise<Response>) {
  const original = session(owner, 'aal1'); const upgraded = session(owner, 'aal2');
  const key = `alprax-mfa-isolation-${++sequence}`; const memory = new Map<string, string>(); const violations: string[] = []; const events: string[] = []; const calls: string[] = [];
  const client = new GoTrueClient({ url: endpoint, storageKey: key, persistSession: true, autoRefreshToken: false, detectSessionInUrl: false,
    storage: { getItem: name => memory.get(name) ?? null, setItem: (name, value) => { memory.set(name, value); }, removeItem: name => { memory.delete(name); } },
    fetch: async (input, init) => {
      try {
        const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
        expect(url.origin).toBe('https://mfa-fixture.invalid'); expect(url.search).toBe(''); expect(new Headers(init?.headers).get('Authorization')).toBe(`Bearer ${original.access_token}`);
        const request = `${init?.method ?? 'GET'} ${url.pathname}`; calls.push(request);
        if (request === 'GET /auth/v1/user') return json(original.user);
        if (request === 'POST /auth/v1/factors/factor/challenge') return json({ id: 'challenge', type: 'totp', expires_at: original.expires_at });
        if (request === 'POST /auth/v1/factors/factor/verify') {
          expect(JSON.parse(String(init?.body))).toEqual({ challenge_id: 'challenge', code: '123456' });
          return verifyResponse ? await verifyResponse() : json(upgraded);
        }
        throw new Error('Unexpected route');
      } catch { violations.push('Unexpected synthetic request'); throw new Error('Offline transport denied'); }
    },
  });
  const subscription = client.onAuthStateChange(event => { if (event === 'MFA_CHALLENGE_VERIFIED') events.push(event); }).data.subscription;
  const close = async () => {
    try { subscription.unsubscribe(); await bounded(client.stopAutoRefresh()); }
    finally { memory.clear(); ownedFixtures.delete(close); }
    expect(violations).toEqual([]);
  };
  // Register before initialization: even setup failure in a second fixture must
  // dispose the first and restore the transport spy through afterEach.
  ownedFixtures.add(close);
  await client.initialize(); expect((await client.setSession(original)).error).toBeNull();
  const challenge = async () => {
    const result = await client.mfa.challenge({ factorId: 'factor' }); expect(result.error).toBeNull();
    const verified = await client.mfa.verify({ factorId: 'factor', challengeId: result.data!.id, code: '123456' });
    expect(verified.error).toBeNull(); return verified.data;
  };
  return { client, original, upgraded, calls, events, challenge,
    storedAccess() { const value = memory.get(key); return value ? (JSON.parse(value) as { access_token: string }).access_token : null; },
    close,
  };
}
function authority(original: ReturnType<typeof session>) {
  const captured: UpgradeSession = { ownerId: original.user.id, sessionId: `session-${original.user.id}`, accessToken: original.access_token, refreshToken: original.refresh_token, assurance: 'aal1' };
  let record: AuthorityRecord = { epoch: 'synthetic-db', generation: 1, phase: 'ready', nonce: null, session: captured };
  const store = {
    read: vi.fn(async () => structuredClone(record)),
    beginFrom: vi.fn(async (expected: ReadyAuthorityIdentity): Promise<AuthorityLease | null> => {
      if (record.phase !== 'ready' || record.epoch !== expected.epoch || record.generation !== expected.generation || record.session?.ownerId !== expected.ownerId || record.session.sessionId !== expected.sessionId) return null;
      record = { ...record, generation: record.generation + 1, phase: 'pending', nonce: 'synthetic-nonce', session: null };
      return { epoch: record.epoch, generation: record.generation, nonce: 'synthetic-nonce' };
    }),
    publish: vi.fn(async (lease: AuthorityLease, verified: unknown) => {
      if (record.phase !== 'pending' || record.epoch !== lease.epoch || record.generation !== lease.generation || record.nonce !== lease.nonce) return false;
      // Only validated controller output reaches this pure authority model.
      record = { ...record, phase: 'ready', nonce: null, session: verified as UpgradeSession }; return true;
    }),
    invalidate: vi.fn(async () => { record = { ...record, generation: record.generation + 1, phase: 'empty', nonce: null, session: null }; }), close: vi.fn(),
  };
  return { store, captured, get record() { return record; } };
}
describe('installed SDK isolated MFA publication with synthetic transport', () => {
  it('publishes verified MFA only to its private session and emits before returning', async () => {
    const fallback = vi.spyOn(globalThis, 'fetch'); const a = await fixture('A'); const b = await fixture('B');
    try {
      await bounded(a.challenge()); a.events.push('returned');
      expect(a.events).toEqual(['MFA_CHALLENGE_VERIFIED', 'returned']); expect(a.storedAccess()).toBe(a.upgraded.access_token); expect(b.storedAccess()).toBe(b.original.access_token); expect(b.events).toEqual([]);
      expect(a.calls).toEqual(['GET /auth/v1/user', 'POST /auth/v1/factors/factor/challenge', 'POST /auth/v1/factors/factor/verify']); expect(b.calls).toEqual(['GET /auth/v1/user']);
    } finally { await a.close(); await b.close(); expect(fallback).not.toHaveBeenCalled(); fallback.mockRestore(); }
  });
  it.each([false, true])('executes candidate controller with real private SDK completion; superseded=%s', async superseded => {
    const fallback = vi.spyOn(globalThis, 'fetch'); const entered = deferred<void>(); const release = deferred<Response>();
    const a = await fixture('A', async () => { entered.resolve(); return release.promise; }); const b = await fixture('B'); const model = authority(a.original);
    const dispose = vi.fn(); const verify = vi.fn(async (raw: unknown): Promise<unknown> => {
      // Injected fixture verification, deliberately NOT a signature/Auth-service verifier.
      expect(raw).toEqual(a.upgraded); return { ...model.captured, accessToken: a.upgraded.access_token, refreshToken: a.upgraded.refresh_token, assurance: 'aal2' };
    });
    const controller = createAuthorityUpgradeController(model.store, { createClient(captured) { expect(captured).toEqual(model.captured); return { initialize: async () => {}, verifyChallenge: async () => a.challenge(), dispose }; }, verifyResult: verify });
    let pending: Promise<boolean> = Promise.resolve(false);
    try {
      pending = controller.upgrade('factor', '123456'); await bounded(entered.promise);
      if (superseded) expect(await controller.logout()).toBe(true);
      release.resolve(json(a.upgraded)); expect(await bounded(pending)).toBe(!superseded);
      expect(a.storedAccess()).toBe(a.upgraded.access_token); expect(a.events).toEqual(['MFA_CHALLENGE_VERIFIED']); expect(b.storedAccess()).toBe(b.original.access_token); expect(b.events).toEqual([]);
      expect(dispose).toHaveBeenCalledOnce(); expect(model.record.phase).toBe(superseded ? 'empty' : 'ready');
      expect(model.store.publish).toHaveBeenCalledTimes(superseded ? 0 : 1); expect(verify).toHaveBeenCalledTimes(superseded ? 0 : 1);
    } finally { release.resolve(json(a.upgraded)); await bounded(pending).catch(() => undefined); controller.close(); await a.close(); await b.close(); expect(fallback).not.toHaveBeenCalled(); fallback.mockRestore(); }
  });
});
