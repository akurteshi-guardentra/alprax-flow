import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { assistantName, assistantServer, whoseAddress } from '../_shared/assistants.ts';
import type { AssistantDatabase, KeyPair } from './database.ts';
import { registerTools } from './tools.ts';

const DIRECTIONS = '/.well-known/oauth-protected-resource';
const LONGEST = 64 * 1024;

export interface AssistantOptions {
  supabaseUrl: string;
  /** The app's own site, where people approve an assistant. */
  site: string;
  database: AssistantDatabase;
  balance: (address: string) => Promise<string | null>;
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), {
  status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers },
});
const refuse = (error: string, status = 400) => json({ error }, status);

function withCors(response: Response) {
  const headers = new Headers(response.headers);
  headers.set('Access-Control-Allow-Origin', '*'); // No cookies are used, so any page may ask. It still needs a key.
  headers.set('Access-Control-Expose-Headers', 'WWW-Authenticate, Mcp-Session-Id, Mcp-Protocol-Version');
  return new Response(response.body, { status: response.status, headers });
}

async function readText(request: Request): Promise<string | null> {
  if (Number(request.headers.get('Content-Length') ?? 0) > LONGEST) return null;
  const text = await request.text();
  return text.length > LONGEST ? null : text;
}

/** Every address comes from settings, never from request headers a caller could forge. */
export function createAssistantHandler({ supabaseUrl, site, database, balance }: AssistantOptions): (request: Request) => Promise<Response> {
  const resource = assistantServer(supabaseUrl);
  const askToSignIn = (wrongKey: boolean) => json({ error: 'unauthorized' }, 401, {
    'WWW-Authenticate': `Bearer resource_metadata="${resource}${DIRECTIONS}", scope="read"`
      + (wrongKey ? ', error="invalid_token", error_description="Connect Alprax again"' : ''),
  });

  /** RFC 7591. Nothing is stored: an assistant is known by the address its codes go to, not by what it calls itself. */
  async function register(request: Request) {
    let addresses: unknown;
    try { addresses = (JSON.parse(await readText(request) ?? '') as { redirect_uris?: unknown } | null)?.redirect_uris; } catch { return refuse('invalid_client_metadata'); }
    const who = Array.isArray(addresses) && addresses.length <= 5 ? whoseAddress(addresses[0]) : null;
    if (!who || !(addresses as unknown[]).every(address => whoseAddress(address) === who)) return refuse('invalid_redirect_uri');
    return json({
      client_id: who, client_name: assistantName[who], redirect_uris: addresses, token_endpoint_auth_method: 'none',
      grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], scope: 'read',
    }, 201);
  }

  async function giveKeys(request: Request) {
    const form = new URLSearchParams(await readText(request) ?? '');
    const value = (name: string) => form.get(name) ?? '';
    if (form.has('resource') && value('resource') !== resource) return refuse('invalid_target');
    let pair: KeyPair | { closed: true } | null;
    switch (value('grant_type')) {
      case 'authorization_code': pair = await database.swapCode(value('code'), value('client_id'), value('redirect_uri'), value('code_verifier')); break;
      case 'refresh_token': pair = await database.renew(value('refresh_token'), value('client_id')); break;
      default: return refuse('unsupported_grant_type');
    }
    if (!pair) return refuse('invalid_grant');
    if ('closed' in pair) return refuse('temporarily_unavailable', 503);
    return json({ access_token: pair.read, token_type: 'Bearer', expires_in: pair.seconds, refresh_token: pair.renew, scope: 'read' });
  }

  async function answer(request: Request) {
    const key = /^Bearer +(\S{1,200})$/i.exec(request.headers.get('Authorization')?.trim() ?? '')?.[1];
    if (!key) return askToSignIn(false);
    switch (await database.check(key)) {
      case 'ok': break;
      case 'closed': return json({ error: 'closed' }, 503, { 'Retry-After': '3600' });
      case 'slow_down': return json({ error: 'slow_down' }, 429, { 'Retry-After': '60' });
      default: return askToSignIn(true);
    }
    // No stream from the server, and no session to end.
    if (request.method !== 'POST') return json({ error: 'method not allowed' }, 405, { Allow: 'POST, OPTIONS' });
    const text = await readText(request);
    if (text === null) return json({ error: 'too large' }, 413);
    let parsedBody: unknown;
    try { parsedBody = JSON.parse(text); } catch { return json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }, 400); }
    // One question per request, as MCP asks since June 2025: the limit counts requests.
    if (Array.isArray(parsedBody)) return json({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Send one question at a time' } }, 400);

    // A new server for every request, so nothing is shared between people.
    const server = new McpServer({ name: 'alprax', title: 'Alprax', version: '2.0.0' }, {
      instructions: 'Read-only access to the Alprax account of the person you work for. Alprax is being tested: all of it is test money. '
        + 'You cannot send money or change anything here. If the person wants to pay someone, tell them to do it in the Alprax app themselves.',
    });
    registerTools(server, database, key, balance);
    const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    await server.connect(transport);
    return transport.handleRequest(request, { parsedBody });
  }

  async function handle(request: Request): Promise<Response> {
    const path = new URL(request.url).pathname.replace(/^.*?\/mcp(?=\/|$)/, '').replace(/\/+$/, '');
    if (path === DIRECTIONS) {
      return request.method === 'GET'
        ? json({ resource, authorization_servers: [site], scopes_supported: ['read'], bearer_methods_supported: ['header'], resource_name: 'Alprax' })
        : json({ error: 'method not allowed' }, 405, { Allow: 'GET, OPTIONS' });
    }
    if (path === '/register' || path === '/token') {
      if (request.method !== 'POST') return json({ error: 'method not allowed' }, 405, { Allow: 'POST, OPTIONS' });
      return path === '/register' ? register(request) : giveKeys(request);
    }
    return path === '' ? answer(request) : json({ error: 'not found' }, 404);
  }

  return async request => {
    if (request.method === 'OPTIONS') {
      return withCors(new Response(null, { status: 204, headers: {
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Authorization, Content-Type, Mcp-Session-Id, Mcp-Protocol-Version, Last-Event-ID',
        'Access-Control-Max-Age': '86400',
      } }));
    }
    try {
      return withCors(await handle(request));
    } catch (error) {
      // Only the kind of error: messages can contain request data.
      console.error('assistant request failed:', error instanceof Error ? error.name : 'unknown');
      return withCors(json({ error: 'server_error' }, 500));
    }
  };
}
