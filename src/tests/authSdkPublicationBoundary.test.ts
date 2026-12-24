// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { GoTrueClient } from '@supabase/auth-js';

// Publication-order proof, NOT cryptographic/Auth-service verification. All sessions,
// credentials and transport responses are synthetic, and all storage is an in-memory Map.
const endpoint = 'https://auth-fixture.invalid/auth/v1';
let fixtureId = 0;
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { promise, resolve }; }
function session(owner: string) {
  const expires = Math.floor(Date.now() / 1000) + 3600;
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({ sub: owner, exp: expires, iat: expires - 3600, aud: 'authenticated' })).toString('base64url');
  return { access_token: `${header}.${payload}.c3ludGhldGlj`, refresh_token: `fixture-refresh-${owner}`, expires_in: 3600, expires_at: expires, token_type: 'bearer', user: { id: owner, aud: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' } };
}
const json = (value: unknown) => new Response(JSON.stringify(value), { status: 200, headers: { 'Content-Type': 'application/json' } });
async function fixture(route: (path: string, init?: RequestInit) => Promise<Response>) {
  const key = `alprax-offline-publication-${++fixtureId}`;
  const memory = new Map<string, string>(); const journal: string[] = []; const violations: string[] = []; const calls: string[] = [];
  const storedOwner = () => { const value = memory.get(key); return value ? (JSON.parse(value) as { user: { id: string } }).user.id : null; };
  const client = new GoTrueClient({
    url: endpoint, storageKey: key, persistSession: true, autoRefreshToken: false, detectSessionInUrl: false,
    storage: {
      getItem: name => memory.get(name) ?? null,
      setItem(name, value) { memory.set(name, value); if (name === key) journal.push(`save:${storedOwner()}`); },
      removeItem(name) { memory.delete(name); if (name === key) journal.push('remove'); },
    },
    fetch: async (input, init) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
      if (url.origin !== new URL(endpoint).origin) { violations.push('unexpected origin'); throw new Error('Offline transport denied'); }
      calls.push(`${init?.method ?? 'GET'} ${url.pathname}${url.search}`);
      try { return await route(url.pathname + url.search, init); }
      catch { violations.push('unexpected route or request'); throw new Error('Offline transport denied'); }
    },
  });
  await client.initialize();
  const subscription = client.onAuthStateChange((event, value) => {
    if (event === 'SIGNED_IN' || event === 'SIGNED_OUT') journal.push(`event:${event}:${value?.user.id ?? 'none'}:stored:${storedOwner() ?? 'none'}`);
  }).data.subscription;
  await client.getSession();
  journal.length = 0;
  return { client, journal, storedOwner, calls, async close() { subscription.unsubscribe(); await client.stopAutoRefresh(); memory.clear(); expect(violations).toEqual([]); } };
}

describe('installed SDK publication boundary with fake transport only', () => {
  it('saves storage and emits SIGNED_IN before setSession returns to the caller', async () => {
    const value = session('A');
    const f = await fixture(async (path, init) => { expect(path).toBe('/auth/v1/user'); expect(new Headers(init?.headers).get('Authorization')).toBe(`Bearer ${value.access_token}`); return json(value.user); });
    try {
      expect((await f.client.setSession(value)).error).toBeNull(); f.journal.push('returned');
      expect(f.journal).toEqual(['save:A', 'event:SIGNED_IN:A:stored:A', 'returned']); expect(f.calls).toEqual(['GET /auth/v1/user']);
    } finally { await f.close(); }
  });
  it('a post-await generation check cannot undo late setSession overwriting newer password sign-in', async () => {
    const a = session('A'); const b = session('B'); const entered = deferred<void>(); const release = deferred<Response>();
    const f = await fixture(async path => {
      if (path === '/auth/v1/user') { entered.resolve(); return release.promise; }
      if (path === '/auth/v1/token?grant_type=password') return json(b);
      throw new Error('Unexpected route');
    });
    let pending: Promise<unknown> = Promise.resolve();
    try {
      let generation = 0; let uiOwner = 'initial'; const expected = generation;
      const oldPublication = f.client.setSession(a).then(result => { expect(result.error).toBeNull(); if (generation !== expected) return false; uiOwner = 'A'; return true; });
      pending = oldPublication;
      await entered.promise;
      generation++; expect((await f.client.signInWithPassword({ email: 'b@example.invalid', password: 'synthetic-password' })).error).toBeNull(); uiOwner = 'B';
      expect(f.storedOwner()).toBe('B');
      release.resolve(json(a.user)); expect(await oldPublication).toBe(false);
      expect(uiOwner).toBe('B'); expect(f.storedOwner()).toBe('A'); expect((await f.client.getSession()).data.session?.user.id).toBe('A');
      expect(f.journal).toEqual(['save:B', 'event:SIGNED_IN:B:stored:B', 'save:A', 'event:SIGNED_IN:A:stored:A']);
      expect(f.calls).toEqual(['GET /auth/v1/user', 'POST /auth/v1/token?grant_type=password']);
    } finally { release.resolve(json(a.user)); await pending.catch(() => undefined); await f.close(); }
  });
  it('late password sign-in can publish after a completed local signout', async () => {
    const a = session('A'); const entered = deferred<void>(); const release = deferred<Response>();
    const f = await fixture(async path => { if (path !== '/auth/v1/token?grant_type=password') throw new Error('Unexpected route'); entered.resolve(); return release.promise; });
    let pending: Promise<unknown> = Promise.resolve();
    try {
      const login = f.client.signInWithPassword({ email: 'a@example.invalid', password: 'synthetic-password' }); pending = login; await entered.promise;
      expect((await f.client.signOut({ scope: 'local' })).error).toBeNull(); expect(f.storedOwner()).toBeNull();
      release.resolve(json(a)); expect((await login).error).toBeNull(); expect(f.storedOwner()).toBe('A');
      expect(f.journal).toEqual(['remove', 'event:SIGNED_OUT:none:stored:none', 'save:A', 'event:SIGNED_IN:A:stored:A']);
      expect(f.calls).toEqual(['POST /auth/v1/token?grant_type=password']);
    } finally { release.resolve(json(a)); await pending.catch(() => undefined); await f.close(); }
  });
});
