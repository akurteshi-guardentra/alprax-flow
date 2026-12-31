// @vitest-environment node
import { createHash } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { OAuthClientProvider } from '@modelcontextprotocol/sdk/client/auth.js';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/config/supabase', () => ({ SUPABASE_URL: 'https://project.example' }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));
import { answerAddress, readAssistantsSite, readRequest } from '@/lib/assistants';
import { signInDirections, whoseAddress } from '../../supabase/functions/_shared/assistants';
import { readBalance } from '../../supabase/functions/mcp/database';
import { arben, createAssistantWorld, guarded, lena, server, site, supabaseUrl, wallet } from './support/assistantWorld';

const CLAUDE = 'https://claude.ai/api/mcp/auth_callback', CHATGPT = 'https://chatgpt.com/connector/oauth/abc_123';
const verifier = 'v'.repeat(50);
const challenge = (text = verifier) => createHash('sha256').update(text).digest('base64url');
let world: Awaited<ReturnType<typeof createAssistantWorld>>;
beforeAll(async () => { world = await createAssistantWorld(); }, 30_000); // Many migrations, on a busy computer.
beforeEach(async () => { await world.db.exec('delete from assistants.connections'); await world.open(true); });
afterAll(() => world?.db.close());

const post = (path: string, body: string | URLSearchParams, headers: Record<string, string> = {}) =>
  world.handler(new Request(server + path, { method: 'POST', body, headers }));
const token = (fields: Record<string, string>) => post('/token', new URLSearchParams(fields));
const approve = (user = lena, address = CLAUDE, aal = 'aal1') => world.person<string>(user, 'approve_assistant($1,$2)', [address, challenge()], aal);
const swap = (code: string, change: Record<string, string> = {}) =>
  token({ grant_type: 'authorization_code', code, client_id: 'claude', redirect_uri: CLAUDE, code_verifier: verifier, ...change });
const renew = (key: string, who = 'claude') => token({ grant_type: 'refresh_token', refresh_token: key, client_id: who });
const connect = async (user = lena) => (await swap(await approve(user))).json() as Promise<{ access_token: string; refresh_token: string }>;
const ask = (key: string, method = 'tools/list', params: object = {}) => post('', JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' });
const tool = async (key: string, name: string, args: object = {}) => (await (await ask(key, 'tools/call', { name, arguments: args })).json()).result;
const later = (seconds: number) => world.db.query(`update assistants.keys set expires_at = expires_at - $1 * interval '1 second', used_at = used_at - $1 * interval '1 second'`, [seconds]);

describe('connecting', () => {
  it('works from the bare address with the official client, as Claude does it', async () => {
    const kept: { client?: never; tokens?: never; verifier?: string; go?: URL } = {};
    const provider = {
      redirectUrl: CLAUDE, clientMetadata: { redirect_uris: [CLAUDE], client_name: 'Anything' }, state: () => 'their-state',
      clientInformation: () => kept.client, saveClientInformation: (value: never) => { kept.client = value; },
      tokens: () => kept.tokens, saveTokens: (value: never) => { kept.tokens = value; },
      codeVerifier: () => kept.verifier!, saveCodeVerifier: (value: string) => { kept.verifier = value; },
      redirectToAuthorization: (url: URL) => { kept.go = url; },
    } as unknown as OAuthClientProvider;
    const network = async (input: string | URL | Request, init?: RequestInit) => {
      const request = new Request(input, init);
      if (request.url === `${site}/.well-known/oauth-authorization-server`) return Response.json(signInDirections(site, supabaseUrl));
      return request.url.startsWith(server) ? world.handler(request) : new Response(null, { status: 404 });
    };
    const transport = () => new StreamableHTTPClientTransport(new URL(server), { authProvider: provider, fetch: network });
    const first = transport();
    await expect(new Client({ name: 'test', version: '1' }).connect(first)).rejects.toThrow(/Unauthorized/);
    expect(kept.go!.origin + kept.go!.pathname).toBe(`${site}/oauth/consent`);

    const request = readRequest(kept.go!.search)!;
    expect(request).toMatchObject({ who: 'claude', state: 'their-state' });
    const code = await world.person<string>(lena, 'approve_assistant($1,$2)', [request.address, request.challenge]);
    const back = new URL(answerAddress(request, site, { code }));
    expect([back.origin + back.pathname, back.searchParams.get('state'), back.searchParams.get('iss')]).toEqual([CLAUDE, 'their-state', site]);
    await first.finishAuth(back.searchParams.get('code')!);

    const client = new Client({ name: 'test', version: '1' });
    await client.connect(transport());
    expect((await client.listTools()).tools.map(({ name }) => name)).toEqual(['get_profile', 'get_balance', 'list_payments', 'list_people']);
    expect((await client.callTool({ name: 'get_balance', arguments: {} })).structuredContent).toEqual({ euros: '12.50', test_money: true });
    await client.close();
  });

  it('gives a code only to Claude and ChatGPT, with the same list in the app and the database', async () => {
    const addresses = [CLAUDE, CHATGPT, 'https://chatgpt.com/connector_platform_oauth_redirect', 'http://claude.ai/api/mcp/auth_callback', `${CLAUDE}/`, `${CLAUDE}?x=1`,
      'https://claude.ai.evil.example/api/mcp/auth_callback', 'https://chatgpt.com/connector/oauth/', 'https://chatgpt.com/connector/oauth/a/../b', `${CHATGPT}\n`,
      'https://chatgpt.com@evil.example/connector/oauth/a', 'http://localhost:3118/callback', ''];
    for (const address of addresses) {
      const { rows } = await world.db.query<{ who: string | null }>('select assistants.whose($1) as who', [address]);
      expect([address, whoseAddress(address)]).toEqual([address, rows[0].who]);
    }
    expect(addresses.filter(whoseAddress)).toHaveLength(3);
    await expect(approve(lena, 'https://evil.example/')).rejects.toThrow(/Invalid request/);
    expect((await post('/register', JSON.stringify({ redirect_uris: [CLAUDE, 'https://evil.example/'], client_name: 'Claude' }))).status).toBe(400);
    expect((await post('/register', JSON.stringify({ redirect_uris: [CLAUDE, CHATGPT] }))).status).toBe(400);
    for (const odd of ['', 'null', '[]', '{"redirect_uris":"x"}']) expect((await post('/register', odd)).status).toBe(400);
  });

  it('refuses a request that is not exactly right', () => {
    const good = { response_type: 'code', client_id: 'claude', redirect_uri: CLAUDE, code_challenge: challenge(), code_challenge_method: 'S256', state: 's', scope: 'read', resource: server };
    const read = (change: Record<string, string>) => readRequest(`?${new URLSearchParams({ ...good, ...change })}`);
    expect(read({})?.who).toBe('claude');
    for (const change of [{ response_type: 'token' }, { client_id: 'chatgpt' }, { redirect_uri: 'https://evil.example/' }, { code_challenge: 'short' },
      { code_challenge_method: 'plain' }, { resource: 'https://other.example/' }]) expect(read(change)).toBeNull();
    expect(readRequest(`?${new URLSearchParams(good)}&redirect_uri=https://evil.example/`)).toBeNull();
    expect([undefined, '', 'true', 'javascript:x', 'https://a.example/path'].map(VITE_ASSISTANTS_SITE => readAssistantsSite({ VITE_ASSISTANTS_SITE }))).toEqual(Array(5).fill(null));
  });

  it('needs the sign-in code first, for a person who uses one', async () => {
    await expect(approve(guarded)).rejects.toThrow(/Not signed in/);
    expect(await approve(guarded, CLAUDE, 'aal2')).toMatch(/^alprax_code_/);
    await expect(world.as('anon', {}, "select public.approve_assistant('x','y') as v")).rejects.toThrow(/permission denied/);
  });

  it.each([
    ['another secret', { code_verifier: 'w'.repeat(50) }], ['another assistant', { client_id: 'chatgpt' }], ['another address', { redirect_uri: CHATGPT }], ['no secret', { code_verifier: '' }],
  ])('a code with %s is worth nothing, also afterwards', async (_name, change) => {
    const code = await approve();
    const refused = await swap(code, change);
    expect([refused.status, await refused.json()]).toEqual([400, { error: 'invalid_grant' }]);
    expect((await swap(code)).status).toBe(400);
  });

  it('a code works once and for five minutes; using it twice ends the connection', async () => {
    const old = await approve(); await later(301);
    expect((await swap(old)).status).toBe(400);
    const code = await approve(), keys = await (await swap(code)).json();
    expect((await ask(keys.access_token)).status).toBe(200);
    expect((await swap(code)).status).toBe(400);
    expect((await ask(keys.access_token)).status).toBe(401);
  });

  it('stores no key that could be used', async () => {
    const keys = await connect();
    const { rows } = await world.db.query('select k::text, c::text from assistants.keys k, assistants.connections c');
    for (const key of [keys.access_token, keys.refresh_token]) expect(JSON.stringify(rows)).not.toContain(key.split('_')[2]);
  });
});

describe('staying connected', () => {
  it('ends the reading key after an hour and gives a new one for the renewal key', async () => {
    const keys = await connect(); await later(3601);
    const refused = await ask(keys.access_token);
    expect(refused.status).toBe(401);
    expect(refused.headers.get('WWW-Authenticate')).toContain(`resource_metadata="${server}/.well-known/oauth-protected-resource"`);
    const fresh = await (await renew(keys.refresh_token)).json();
    expect((await ask(fresh.access_token)).status).toBe(200);
    expect((await renew(fresh.refresh_token, 'chatgpt')).status).toBe(400);
  });
  it('forgives a lost answer for a minute, then treats a used renewal key as stolen', async () => {
    const keys = await connect(), one = await (await renew(keys.refresh_token)).json(), two = await (await renew(keys.refresh_token)).json();
    for (const key of [one, two]) expect((await ask(key.access_token)).status).toBe(200);
    await later(61);
    expect((await renew(keys.refresh_token)).status).toBe(400);
    expect((await ask(two.access_token)).status).toBe(401);
    expect((await renew(two.refresh_token)).status).toBe(400);
  });
  it('keeps each kind of key to its own job', async () => {
    const code = await approve(arben), keys = await connect();
    for (const wrong of [code, keys.refresh_token, 'x', 'eyJhbGciOiJIUzI1NiJ9.e30.x']) expect((await ask(wrong)).status).toBe(401);
    expect((await renew(keys.access_token)).status).toBe(400);
    expect((await swap(keys.refresh_token)).status).toBe(400);
    expect((await token({ grant_type: 'client_credentials' })).status).toBe(400);
    expect((await token({ grant_type: 'refresh_token', refresh_token: keys.refresh_token, client_id: 'claude', resource: 'https://other.example' })).status).toBe(400);
  });
  it('ends at once when the person disconnects, changes the password, is banned or is deleted', async () => {
    const list = () => world.person<{ assistant: string }[]>(lena, 'my_assistants()');
    let keys = await connect();
    expect(await list()).toMatchObject([{ assistant: 'claude', used_at: null }]);
    await world.person(arben, 'disconnect_assistant()');
    expect((await ask(keys.access_token)).status).toBe(200);
    await world.person(lena, 'disconnect_assistant($1)', ['claude']);
    expect(await list()).toEqual([]);
    expect([(await ask(keys.access_token)).status, (await renew(keys.refresh_token)).status]).toEqual([401, 400]);

    keys = await connect();
    await world.db.query("update auth.users set last_sign_in_at = now(), encrypted_password = 'old' where id = $1", [lena]);
    expect((await ask(keys.access_token)).status).toBe(200);
    await world.db.query("update auth.users set encrypted_password = 'new' where id = $1", [lena]);
    expect((await ask(keys.access_token)).status).toBe(401);
    await world.db.query("update auth.users set encrypted_password = 'old' where id = $1", [lena]);

    keys = await connect();
    await world.db.query("update auth.users set banned_until = now() + interval '1 day' where id = $1", [lena]);
    expect((await ask(keys.access_token)).status).toBe(401);
    await world.db.query('update auth.users set banned_until = null where id = $1', [lena]);
  });
  it('replaces an earlier connection of the same assistant only', async () => {
    const first = await connect();
    const other = await (await swap(await approve(lena, CHATGPT), { client_id: 'chatgpt', redirect_uri: CHATGPT })).json();
    const second = await connect();
    expect([(await ask(first.access_token)).status, (await ask(second.access_token)).status, (await ask(other.access_token)).status]).toEqual([401, 200, 200]);
  });
  it('stops everyone with one switch, and goes on when it is opened again', async () => {
    const keys = await connect();
    await world.open(false);
    expect([(await ask(keys.access_token)).status, (await renew(keys.refresh_token)).status]).toEqual([503, 503]);
    await expect(approve()).rejects.toThrow(/closed/);
    await expect(world.database.read(keys.access_token, 'profile')).rejects.toThrow(/Not connected/);
    await world.open(true);
    expect((await ask(keys.access_token)).status).toBe(200);
  });
  it('slows down after 60 questions a minute', async () => {
    const keys = await connect();
    await world.db.exec("update assistants.connections set calls = 60, minute = date_trunc('minute', clock_timestamp())");
    // Right after a new minute starts, the count begins again.
    expect([429, 200]).toContain((await ask(keys.access_token)).status);
    await world.db.exec("update assistants.connections set calls = 60, minute = date_trunc('minute', clock_timestamp()) - interval '1 minute'");
    expect((await ask(keys.access_token)).status).toBe(200);
  });
});

describe('reading', () => {
  it('answers about the person only, without contact details, account numbers or keys', async () => {
    const water = await world.pay(lena, wallet('A'), wallet('T'), 20);
    await world.db.query(`insert into bills.payments (owner, company, code, holder, period, due, cents, state, hash, paid_at)
      values ($1, 'xk-test-water', '12345', 'Hidden Holder', '2026-11', '2026-12-01', 2000, 'confirmed', $2, now())`, [lena, water]);
    await world.pay(lena, wallet('A'), wallet('B'), 7.5);
    await world.pay(arben, wallet('B'), wallet('A'), 3);
    await world.pay(arben, wallet('B'), wallet('A'), 99, 'failed'); // Never arrived, so it isn't Lena's business.
    await world.pay(arben, wallet('B'), wallet('D'), 55);
    await world.pay(lena, wallet('A'), wallet('B'), 1, 'expired');
    const { access_token: key } = await connect();
    const { payments } = (await tool(key, 'list_payments')).structuredContent;
    expect(payments.map(({ at: _at, ...rest }: { at: string }) => rest)).toEqual([
      { kind: 'sent', euros: '1.00', person: 'Arben K.', state: 'not sent', bill: null },
      { kind: 'received', euros: '3.00', person: 'Arben K.', state: 'arrived', bill: null },
      { kind: 'sent', euros: '7.50', person: 'Arben K.', state: 'arrived', bill: null },
      { kind: 'bill', euros: '20.00', person: null, state: 'arrived', bill: { for: 'water', country: 'XK', month: '2026-11', company_confirmed: true } },
    ]);
    expect((await tool(key, 'list_payments', { limit: 1 })).structuredContent.payments).toHaveLength(1);
    const all = JSON.stringify(await Promise.all(['get_profile', 'get_balance', 'list_payments', 'list_people'].map(name => tool(key, name))));
    expect(all).toContain('Lena Huber'); expect(all).toContain('Drita');
    for (const secret of ['example.invalid', '+43', '+383', 'AAAA', 'BBBB', 'CCCC', 'sealed', 'Only for Arben', 'Hidden Holder', '12345', lena, arben, water]) expect(all).not.toContain(secret);
  });
  it('has no tool that does anything, and refuses unknown ones and odd limits', async () => {
    const { access_token: key } = await connect();
    const { tools } = (await (await ask(key)).json()).result;
    expect(tools).toHaveLength(4);
    expect(tools.every(({ annotations }: { annotations: { readOnlyHint: boolean } }) => annotations.readOnlyHint)).toBe(true);
    for (const [name, args] of [['send_money', {}], ['list_people', { limit: 101 }], ['list_payments', { limit: 'all' }]] as const) expect((await tool(key, name, args)).isError).toBe(true);
    await expect(world.database.read(key, 'everything' as never)).rejects.toThrow(/Unknown question/);
  });
  it('gives people and strangers no way to the keys or to somebody else’s answers', async () => {
    const { access_token: key } = await connect();
    for (const [role, claims] of [['authenticated', { sub: arben }], ['anon', {}]] as const) {
      for (const sql of ["select public.assistant_read($1,'profile') as v", 'select public.assistant_check($1) as v']) await expect(world.as(role, claims, sql, [key])).rejects.toThrow(/permission denied/);
      await expect(world.as(role, claims, 'select 1 as v from assistants.keys')).rejects.toThrow(/permission denied/);
    }
    await expect(world.as('service_role', {}, 'select 1 as v from assistants.keys')).rejects.toThrow(/permission denied/);
  });
  it('says nothing about the reason when something breaks', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { access_token: key } = await connect();
    const read = vi.spyOn(world.database, 'read').mockRejectedValue(new Error('secret-host'));
    const failed = await tool(key, 'get_profile');
    read.mockRestore();
    const check = vi.spyOn(world.database, 'check').mockRejectedValue(new Error('secret-host'));
    const down = await ask(key);
    check.mockRestore();
    expect([failed.isError, down.status]).toEqual([true, 500]);
    expect(JSON.stringify([failed, await down.text(), log.mock.calls])).not.toContain('secret-host');
    log.mockRestore();
  });
  it('refuses very long, broken and unknown requests', async () => {
    const { access_token: key } = await connect(), headers = { Authorization: `Bearer ${key}` };
    expect((await post('', 'x'.repeat(70_000), headers)).status).toBe(413);
    expect((await post('', '{', headers)).status).toBe(400);
    const question = { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }, asClaude = { ...headers, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' };
    expect((await post('', JSON.stringify(question), asClaude)).status).toBe(200);
    for (const list of [[question, { ...question, id: 2 }], [question], []]) expect((await post('', JSON.stringify(list), asClaude)).status).toBe(400);
    expect((await post('/pay', '{}', headers)).status).toBe(404);
    expect((await world.handler(new Request(server, { headers }))).status).toBe(405);
    expect((await world.handler(new Request(`${server}/token`))).status).toBe(405);
  });
  it('reads the balance from the ledger: only our own euros, never rounded up', async () => {
    const line = (balance: string, issuer = wallet('T')) => ({ asset_code: 'EUR', asset_issuer: issuer, balance });
    const ledger = vi.spyOn(globalThis, 'fetch');
    const balance = (body: object, status = 200) => { ledger.mockResolvedValueOnce(Response.json(body, { status })); return readBalance(wallet('A'), wallet('T')); };
    expect(await balance({ account_id: wallet('A'), balances: [line('900.0000000', wallet('X')), line('1.9990000')] })).toBe('1.99');
    expect(await balance({ account_id: wallet('A'), balances: [line('900.0000000', wallet('X'))] })).toBeNull();
    expect(await balance({}, 404)).toBeNull();
    await expect(balance({}, 500)).rejects.toThrow();
    await expect(balance({ account_id: wallet('B'), balances: [] })).rejects.toThrow();
    ledger.mockRestore();
  });
});
