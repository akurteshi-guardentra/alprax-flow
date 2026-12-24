// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { generateKeyPairSync, sign, webcrypto } from 'node:crypto';
import { GoTrueClient } from '@supabase/auth-js';
import { createSessionAssuranceVerifier } from '../../supabase/functions/_shared/session-assurance-verifier';

const owner = '11111111-1111-4111-8111-111111111111';
const session = '22222222-2222-4222-8222-222222222222';
const issuer = 'https://fixture.supabase.co/auth/v1';
const policy = { sensitive: 'aal2', ordinary: 'aal1' };
const claims = () => ({ iss: issuer, aud: 'authenticated', sub: owner, session_id: session, role: 'authenticated', aal: 'aal2', iat: 900, exp: 2000, is_anonymous: false });
const response = (value: unknown = claims(), alg: unknown = 'ES256') => ({ data: { claims: value, header: { alg } }, error: null });
function fixture() {
  const client = { getClaims: vi.fn().mockResolvedValue(response()), getUser: vi.fn().mockResolvedValue({ data: { user: { id: owner } }, error: null }) };
  const config = { expectedIssuer: issuer, expectedAudience: 'authenticated' as const, trustedActionPolicy: { ...policy }, nowSeconds: () => 1000 };
  return { client, config, verifier: createSessionAssuranceVerifier(client, config) };
}
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('unwired exact-bearer assurance candidate', () => {
  it('binds verified claims and Auth user to the same exact bearer', async () => {
    const { client, verifier } = fixture(); const result = await verifier.authenticateForAction('synthetic-bearer', 'sensitive');
    expect(client.getClaims).toHaveBeenCalledExactlyOnceWith('synthetic-bearer'); expect(client.getUser).toHaveBeenCalledExactlyOnceWith('synthetic-bearer');
    expect(result).toEqual({ ownerId: owner, sessionId: session, assurance: 'aal2', expiresAt: 2000 }); expect(Object.isFrozen(result)).toBe(true);
  });
  it.each(['', 'with whitespace', 'x'.repeat(16385)])('rejects malformed bearer before verification', async token => {
    const { client, verifier } = fixture(); expect(await verifier.authenticateForAction(token, 'sensitive')).toBeNull(); expect(client.getClaims).not.toHaveBeenCalled();
  });
  it.each([null, {}, { sensitive: 'verified' }, Object.create({ sensitive: 'aal1' })])('denies unknown or malformed trusted policy without auth calls', trustedActionPolicy => {
    const { client, config } = fixture(); const verifier = createSessionAssuranceVerifier(client, { ...config, trustedActionPolicy });
    return verifier.authenticateForAction('token', 'sensitive').then(result => { expect(result).toBeNull(); expect(client.getClaims).not.toHaveBeenCalled(); expect(client.getUser).not.toHaveBeenCalled(); });
  });
  it('does not adopt a caller-mutated policy downgrade', async () => {
    const { client, config } = fixture(); const verifier = createSessionAssuranceVerifier(client, config);
    config.trustedActionPolicy.sensitive = 'aal1'; client.getClaims.mockResolvedValue(response({ ...claims(), aal: 'aal1' }));
    expect(await verifier.authenticateForAction('token', 'sensitive')).toBeNull(); expect(client.getUser).not.toHaveBeenCalled();
  });
  it.each(['unknown', 'constructor', 'toString'])('rejects unclassified action %s before auth/effects', async action => {
    const { client, verifier } = fixture(); expect(await verifier.authenticateForAction('token', action)).toBeNull(); expect(client.getClaims).not.toHaveBeenCalled(); expect(client.getUser).not.toHaveBeenCalled();
  });
  it.each([
    { iss: 'https://other.supabase.co/auth/v1' }, { aud: 'anon' }, { aud: ['authenticated', 42] }, { role: 'service_role' }, { role: 'anon' }, { is_anonymous: true }, { is_anonymous: 'false' },
    { sub: session }, { session_id: '' }, { sub: '' }, { aal: 'aal1' }, { aal: 'aal3' }, { aal: undefined },
    { exp: 1000 }, { exp: Infinity }, { exp: '2000' }, { exp: 2000.5 }, { iat: 1001 }, { iat: undefined }, { iat: -1 }, { nbf: 1001 }, { nbf: '900' },
  ])('denies invalid claim boundary %j', async override => {
    const { client, verifier } = fixture(); client.getClaims.mockResolvedValue(response({ ...claims(), ...override }));
    expect(await verifier.authenticateForAction('token', 'sensitive')).toBeNull();
    // A different valid UUID reaches getUser only to be denied by owner binding.
    if (!('sub' in override && override.sub === session)) expect(client.getUser).not.toHaveBeenCalled();
  });
  it.each(['none', 'HS512', undefined, { toString: () => 'ES256' }])('rejects unknown/nonliteral algorithm', async algorithm => {
    const { client, verifier } = fixture(); client.getClaims.mockResolvedValue({ data: { claims: claims(), header: { alg: algorithm } }, error: null }); expect(await verifier.authenticateForAction('token', 'sensitive')).toBeNull(); expect(client.getUser).not.toHaveBeenCalled();
  });
  it('accepts matching audience arrays and lower policy requirement without elevating AAL', async () => {
    const { client, verifier } = fixture(); client.getClaims.mockResolvedValue(response({ ...claims(), aal: 'aal1', aud: ['other', 'authenticated'], nbf: 900 }));
    expect(await verifier.authenticateForAction('token', 'ordinary')).toMatchObject({ assurance: 'aal1' });
  });
  it.each([{ data: null, error: { message: 'private' } }, { data: null, error: null }, { data: { claims: claims() }, error: null }])('denies unsuccessful/malformed verifier response', async result => {
    const { client, verifier } = fixture(); client.getClaims.mockResolvedValue(result); expect(await verifier.authenticateForAction('token', 'sensitive')).toBeNull(); expect(client.getUser).not.toHaveBeenCalled();
  });
  it.each([{ data: { user: { id: session } }, error: null }, { data: { user: { id: owner } }, error: { message: 'private' } }, { data: { user: null }, error: null }])('denies invalid same-bearer user result', async result => {
    const { client, verifier } = fixture(); client.getUser.mockResolvedValue(result); expect(await verifier.authenticateForAction('token', 'sensitive')).toBeNull();
  });
  it('rechecks expiry after delayed identity validation', async () => {
    const { client, config } = fixture(); let time = 1000; config.nowSeconds = () => time; const verifier = createSessionAssuranceVerifier(client, config);
    client.getUser.mockImplementation(async () => { time = 2000; return { data: { user: { id: owner } }, error: null }; });
    expect(await verifier.authenticateForAction('token', 'sensitive')).toBeNull();
  });
  it('snapshots configuration, method references and claims before later mutation', async () => {
    const { client, config } = fixture(); const payload = claims(); client.getClaims.mockResolvedValue(response(payload)); const verifier = createSessionAssuranceVerifier(client, config);
    config.expectedIssuer = 'https://other.supabase.co/auth/v1'; config.trustedActionPolicy.sensitive = 'aal1';
    client.getUser.mockImplementation(async () => { payload.sub = session; payload.exp = 1; return { data: { user: { id: owner } }, error: null }; });
    client.getClaims = vi.fn(() => { throw new Error('replaced method'); });
    expect(await verifier.authenticateForAction('token', 'sensitive')).toMatchObject({ ownerId: owner, expiresAt: 2000 });
  });
  it.each(['getClaims', 'getUser'] as const)('sanitizes thrown %s failures without logging', async method => {
    const { client, verifier } = fixture(); const log = vi.spyOn(console, 'error'); client[method].mockRejectedValue(new Error('private credential details'));
    await expect(verifier.authenticateForAction('token', 'sensitive')).rejects.toThrow('Session assurance unavailable'); expect(log).not.toHaveBeenCalled();
  });
  it.each(['http://fixture.supabase.co/auth/v1', issuer + '?x=1', issuer + '#x', 'https://user:pass@fixture.supabase.co/auth/v1', 'not-a-url'])('rejects invalid trusted issuer configuration', expectedIssuer => {
    const { client, config } = fixture(); expect(() => createSessionAssuranceVerifier(client, { ...config, expectedIssuer })).toThrow('Invalid assurance configuration');
  });
});

describe('installed SDK signature verification with synthetic ES256 fixtures only', () => {
  it('verifies signed fixtures, rejects tampering/expiry, and adds issuer/audience checks beyond SDK', async () => {
    vi.stubGlobal('crypto', webcrypto);
    const deniedFetch = vi.fn(async () => { throw new Error('Network forbidden'); });
    const storage = { getItem: vi.fn(() => { throw new Error('Storage forbidden'); }), setItem: vi.fn(), removeItem: vi.fn() };
    const client = new GoTrueClient({ url: issuer, persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: 'alprax-synthetic-assurance-test', fetch: deniedFetch, storage });
    try {
      await client.initialize();
      // These throwaway signing keys never leave this test or represent an Alprax user.
      const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
      const exported = publicKey.export({ format: 'jwk' });
      if (!exported.x || !exported.y) throw new Error('Invalid synthetic fixture key');
      const jwks: NonNullable<NonNullable<Parameters<GoTrueClient['getClaims']>[1]>['jwks']> = { keys: [{ kty: 'EC', crv: 'P-256', x: exported.x, y: exported.y, kid: 'fixture-key', alg: 'ES256', use: 'sig', key_ops: ['verify'] }] };
      const now = Math.floor(Date.now() / 1000);
      const signed = (override: Record<string, unknown> = {}) => {
        const header = Buffer.from(JSON.stringify({ alg: 'ES256', kid: 'fixture-key', typ: 'JWT' })).toString('base64url');
        const payload = Buffer.from(JSON.stringify({ ...claims(), iat: now - 10, exp: now + 300, ...override })).toString('base64url');
        const unsigned = `${header}.${payload}`;
        return `${unsigned}.${sign('sha256', Buffer.from(unsigned), { key: privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64url')}`;
      };
      const getClaims = (token: string) => client.getClaims(token, { jwks });
      const getUser = vi.fn(async () => ({ data: { user: { id: owner } }, error: null }));
      const verifier = createSessionAssuranceVerifier({ getClaims, getUser }, { expectedIssuer: issuer, expectedAudience: 'authenticated', trustedActionPolicy: policy });
      expect((await getClaims(signed())).error).toBeNull();
      expect(await verifier.authenticateForAction(signed(), 'sensitive')).toMatchObject({ ownerId: owner });
      const token = signed(); const parts = token.split('.'); parts[1] = Buffer.from(JSON.stringify({ ...claims(), iat: now - 10, exp: now + 600 })).toString('base64url');
      expect((await getClaims(parts.join('.'))).error).not.toBeNull(); expect(await verifier.authenticateForAction(parts.join('.'), 'sensitive')).toBeNull();
      await expect(verifier.authenticateForAction(signed({ exp: now - 1 }), 'sensitive')).rejects.toThrow('Session assurance unavailable');
      for (const override of [{ iss: 'https://other.supabase.co/auth/v1' }, { aud: 'wrong-audience' }]) {
        const other = signed(override); expect((await getClaims(other)).error).toBeNull(); expect(await verifier.authenticateForAction(other, 'sensitive')).toBeNull();
      }
      expect(getUser).toHaveBeenCalledTimes(1);
    } finally {
      await client.stopAutoRefresh();
      expect(deniedFetch).not.toHaveBeenCalled(); expect(storage.getItem).not.toHaveBeenCalled(); expect(storage.setItem).not.toHaveBeenCalled(); expect(storage.removeItem).not.toHaveBeenCalled();
    }
  });
});
