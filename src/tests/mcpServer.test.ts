// @vitest-environment node
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type CryptoKey, type JWTVerifyGetKey } from 'jose';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createMcpHandler } from '../../supabase/functions/mcp/handler.ts';

const supabaseUrl = 'https://project.invalid';
const issuer = `${supabaseUrl}/auth/v1`;
const url = 'http://edge-runtime.internal/mcp';
let key: CryptoKey;
let foreignKey: CryptoKey;
let keys: JWTVerifyGetKey;

beforeAll(async () => {
  const pair = await generateKeyPair('ES256');
  key = pair.privateKey;
  foreignKey = (await generateKeyPair('ES256')).privateKey;
  keys = createLocalJWKSet({ keys: [{ ...await exportJWK(pair.publicKey), alg: 'ES256' }] });
});

interface TokenOptions { claims?: Record<string, unknown>; iss?: string; aud?: string; exp?: string | number; typ?: string; signer?: CryptoKey }
function token({ claims = { client_id: 'client-1' }, iss = issuer, aud = 'authenticated', exp = '5m', typ = 'JWT', signer = key }: TokenOptions = {}) {
  return new SignJWT({ sub: 'user-1', ...claims }).setProtectedHeader({ alg: 'ES256', typ })
    .setIssuer(iss).setAudience(aud).setExpirationTime(exp).sign(signer);
}

/** Records each query and answers every one with the same result. */
function database(result: { data: unknown; error: { message: string } | null }) {
  const calls: unknown[][] = [];
  const query: Record<string, unknown> = { then: (resolve: (value: unknown) => void) => resolve(result) };
  for (const name of ['from', 'select', 'eq', 'order', 'limit', 'maybeSingle']) {
    query[name] = (...args: unknown[]) => { calls.push([name, ...args]); return query; };
  }
  return { client: query as unknown as SupabaseClient, calls };
}

function rpc(bearer: string | null, method: string, params: unknown = {}, headers: Record<string, string> = {}) {
  return new Request(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json', Accept: 'application/json, text/event-stream',
      ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}), ...headers,
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
}

function setup(result: Parameters<typeof database>[0] = { data: [], error: null }) {
  const db = database(result);
  const clientFor = vi.fn(() => db.client);
  return { ...db, clientFor, handler: createMcpHandler({ supabaseUrl, publishableKey: 'sb_publishable_test', keys, clientFor }) };
}

describe('MCP server access', () => {
  it('publishes discovery metadata from configuration, not forwarded headers', async () => {
    const response = await setup().handler(new Request(`${url}/.well-known/oauth-protected-resource`, {
      headers: { 'X-Forwarded-Host': 'attacker.invalid' },
    }));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      resource: `${supabaseUrl}/functions/v1/mcp`, authorization_servers: [issuer],
    });
  });

  it('challenges a caller without a token and points to the metadata', async () => {
    const { handler, clientFor } = setup();
    const response = await handler(rpc(null, 'tools/list'));
    expect(response.status).toBe(401);
    expect(response.headers.get('WWW-Authenticate')).toContain(`resource_metadata="${supabaseUrl}/functions/v1/mcp/.well-known/oauth-protected-resource"`);
    expect(clientFor).not.toHaveBeenCalled();
  });

  it.each<[string, () => Promise<string>]>([
    ['an ordinary app session', () => token({ claims: {} })],
    ['a blank OAuth client', () => token({ claims: { client_id: ' ' } })],
    ['a blank subject', () => token({ claims: { client_id: 'client-1', sub: '' } })],
    ['another issuer', () => token({ iss: 'https://other.invalid/auth/v1' })],
    ['another audience', () => token({ aud: 'anon' })],
    ['an expired token', () => token({ exp: Math.floor(Date.now() / 1000) - 3600 })],
    ['another signing key', () => token({ signer: foreignKey })],
    ['another token type', () => token({ typ: 'logout+jwt' })],
    ['a shared-secret signature', () => new SignJWT({ client_id: 'client-1' }).setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setSubject('user-1').setIssuer(issuer).setAudience('authenticated').setExpirationTime('5m').sign(new Uint8Array(32))],
    ['an unsigned token', async () => `${btoa('{"alg":"none","typ":"JWT"}').replace(/=+$/, '')}.e30.`],
    ['a malformed token', async () => 'not-a-token'],
  ])('refuses %s', async (_name, make) => {
    const { handler, clientFor } = setup();
    const response = await handler(rpc(await make(), 'tools/list'));
    expect(response.status).toBe(401);
    expect(response.headers.get('WWW-Authenticate')).toContain('error="invalid_token"');
    expect(clientFor).not.toHaveBeenCalled();
  });

  it('reports a signing-key outage as a server error without leaking details', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const handler = createMcpHandler({
      supabaseUrl, publishableKey: 'x', keys: async () => { throw new TypeError('fetch failed: secret-host'); },
    });
    const response = await handler(rpc(await token(), 'tools/list'));
    expect(response.status).toBe(500);
    expect(await response.text()).not.toContain('secret-host');
    expect(JSON.stringify(log.mock.calls)).not.toContain('secret-host');
    log.mockRestore();
  });

  it('does not open a long-lived stream', async () => {
    const response = await setup().handler(new Request(url, { headers: { Authorization: `Bearer ${await token()}` } }));
    expect(response.status).toBe(405);
  });
});

describe('MCP tools', () => {
  it('lists exactly the three read-only tools', async () => {
    const body = await (await setup().handler(rpc(await token(), 'tools/list'))).json();
    expect(body.result.tools.map((tool: { name: string }) => tool.name)).toEqual(['get_profile', 'list_contacts', 'list_transactions']);
    expect(body.result.tools.every((tool: { annotations: { readOnlyHint: boolean } }) => tool.annotations.readOnlyHint)).toBe(true);
  });

  it.each([
    ['get_profile', 'profiles', ['eq', 'id', 'user-1'], 'profile'],
    ['list_contacts', 'favorite_recipients', ['eq', 'user_id', 'user-1'], 'contacts'],
    ['list_transactions', 'stellar_transactions', ['eq', 'user_id', 'user-1'], 'transactions'],
  ])('%s reads only the caller’s rows with the caller’s token', async (name, table, filter, key) => {
    const { handler, calls, clientFor } = setup({ data: [{ id: 'row' }], error: null });
    const bearer = await token();
    const body = await (await handler(rpc(bearer, 'tools/call', { name, arguments: {} }))).json();
    expect(clientFor).toHaveBeenCalledWith({ userId: 'user-1', token: bearer });
    expect(calls[0]).toEqual(['from', table]);
    expect(calls).toContainEqual(filter);
    expect(body.result.structuredContent).toEqual({ [key]: [{ id: 'row' }] });
  });

  it('bounds the transaction limit', async () => {
    const { handler, calls } = setup();
    const bearer = await token();
    await handler(rpc(bearer, 'tools/call', { name: 'list_transactions', arguments: {} }));
    expect(calls).toContainEqual(['limit', 20]);
    calls.length = 0;
    const body = await (await handler(rpc(bearer, 'tools/call', { name: 'list_transactions', arguments: { limit: 101 } }))).json();
    expect(body.result.isError).toBe(true);
    expect(calls).toEqual([]);
  });

  it('returns a database error as a tool error', async () => {
    const { handler } = setup({ data: null, error: { message: 'denied' } });
    const body = await (await handler(rpc(await token(), 'tools/call', { name: 'get_profile' }))).json();
    expect(body.result).toMatchObject({ isError: true, content: [{ text: 'denied' }] });
  });
});
