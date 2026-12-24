import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { createRemoteJWKSet, type JWTVerifyGetKey } from 'jose';
import { parseBearer, TokenRejected, verifyCaller, type McpCaller } from './auth.ts';
import { registerTools } from './tools.ts';

const METADATA_PATH = '/.well-known/oauth-protected-resource';

export interface McpOptions {
  supabaseUrl: string;
  publishableKey: string;
  /** Replaced in tests; defaults to the project's published signing keys. */
  keys?: JWTVerifyGetKey;
  clientFor?: (caller: McpCaller) => SupabaseClient;
}

function json(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers },
  });
}

function withCors(response: Response) {
  const headers = new Headers(response.headers);
  headers.set('Access-Control-Allow-Origin', '*');
  headers.set('Access-Control-Expose-Headers', 'WWW-Authenticate, Mcp-Session-Id, Mcp-Protocol-Version');
  return new Response(response.body, { status: response.status, headers });
}

/** Every URL comes from configuration, never from request headers a caller could forge. */
export function createMcpHandler(options: McpOptions): (request: Request) => Promise<Response> {
  const base = options.supabaseUrl.replace(/\/+$/, '');
  const issuer = `${base}/auth/v1`;
  const resource = `${base}/functions/v1/mcp`;
  const keys = options.keys ?? createRemoteJWKSet(new URL(`${issuer}/.well-known/jwks.json`));
  const clientFor = options.clientFor ?? (caller => createClient(base, options.publishableKey, {
    global: { headers: { Authorization: `Bearer ${caller.token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  }));

  const challenge = (description?: string) => json({ error: 'unauthorized' }, 401, {
    'WWW-Authenticate': `Bearer realm="mcp", resource_metadata="${resource}${METADATA_PATH}"`
      + (description ? `, error="invalid_token", error_description="${description}"` : ''),
  });

  async function handle(request: Request): Promise<Response> {
    if (new URL(request.url).pathname.replace(/\/+$/, '').endsWith(METADATA_PATH)) {
      if (request.method !== 'GET') return json({ error: 'method not allowed' }, 405, { Allow: 'GET, OPTIONS' });
      return json({
        resource, authorization_servers: [issuer], bearer_methods_supported: ['header'], resource_name: 'Alprax',
      });
    }

    const token = parseBearer(request.headers.get('Authorization'));
    if (!token) return challenge();
    let caller: McpCaller;
    try {
      caller = await verifyCaller(token, issuer, keys);
    } catch (error) {
      if (error instanceof TokenRejected) return challenge(error.message);
      throw error;
    }

    // No server-initiated stream or session to end.
    if (request.method !== 'POST') return json({ error: 'method not allowed' }, 405, { Allow: 'POST, OPTIONS' });

    // Stateless: a new server per request, so nothing is shared between callers.
    const server = new McpServer({ name: 'alprax', title: 'Alprax', version: '1.0.0' }, {
      instructions: 'Read-only tools for the signed-in Alprax user: view your profile, saved contacts, and recent payments. Amounts use fiat currency and permissions follow your account.',
    });
    registerTools(server, clientFor(caller), caller.userId);
    const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    await server.connect(transport);
    return transport.handleRequest(request);
  }

  return async request => {
    if (request.method === 'OPTIONS') {
      return withCors(new Response(null, {
        status: 204,
        headers: {
          'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
          'Access-Control-Allow-Headers': 'Authorization, Content-Type, Mcp-Session-Id, Mcp-Protocol-Version, Last-Event-ID',
          'Access-Control-Max-Age': '86400',
        },
      }));
    }
    try {
      return withCors(await handle(request));
    } catch (error) {
      // Name only: messages can contain request data.
      console.error('mcp request failed:', error instanceof Error ? error.name : 'unknown');
      return withCors(json({ jsonrpc: '2.0', id: null, error: { code: -32603, message: 'internal error' } }, 500));
    }
  };
}
