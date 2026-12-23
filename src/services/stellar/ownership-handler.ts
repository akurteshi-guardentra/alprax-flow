import { StrKey } from '@stellar/stellar-sdk';
import { readBody, BodyReadInterrupted } from '../../../supabase/functions/_shared/bounded-json-body.ts';
import type { createWalletChallengeIssuer } from './ownership-issuance';
import type { createWalletOwnershipRuntime } from './ownership-runtime';
import type { createWalletOwnershipStatus } from './ownership-status';

type Configuration =
  | { mode: 'issue'; run: ReturnType<typeof createWalletChallengeIssuer> }
  | { mode: 'complete'; run: ReturnType<typeof createWalletOwnershipRuntime> }
  | { mode: 'status'; run: ReturnType<typeof createWalletOwnershipStatus> };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function reply(status: number, body: object) {
  return new Response(JSON.stringify(body), { status, headers: {
    'Content-Type': 'application/json', 'Cache-Control': 'no-store',
  } });
}

/** Unregistered server boundary; mode/runtime/configuration are never body fields.
 * Uses the existing 4096-byte body cap and deadline. No CORS/deployment grants.
 */
export function createWalletOwnershipHandler(config: Configuration, bodyTimeoutMs = 10000) {
  const mode = config.mode, run = config.run;
  if (!['issue', 'complete', 'status'].includes(mode)
    || !Number.isInteger(bodyTimeoutMs) || bodyTimeoutMs < 1 || bodyTimeoutMs > 30000) {
    throw new Error('Invalid ownership handler configuration');
  }
  const keys = mode === 'issue' ? ['source'] : mode === 'status'
    ? ['source', 'challengeId'] : ['source', 'challengeId', 'envelope'];
  return async (request: Request): Promise<Response> => {
    if (request.method !== 'POST') {
      const response = reply(405, { error: 'Method not allowed' });
      response.headers.set('Allow', 'POST'); return response;
    }
    const header = request.headers.get('Authorization') ?? '';
    const bearer = /^Bearer ([^\s]+)$/.exec(header);
    if (!bearer || header.length > 16384) return reply(401, { error: 'Unauthorized' });
    if (request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
      return reply(415, { error: 'JSON required' });
    }
    try {
      const body = await readBody(request, bodyTimeoutMs);
      if (request.signal.aborted) throw new BodyReadInterrupted();
      if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('Invalid body');
      const value = body as Record<string, unknown>;
      if (Object.keys(value).some(key => !keys.includes(key)) || keys.some(key => typeof value[key] !== 'string')
        || !StrKey.isValidEd25519PublicKey(value.source as string)
        || (mode !== 'issue' && !uuid.test(value.challengeId as string))
        || (mode === 'complete' && !(value.envelope as string).length)) throw new Error('Invalid body');
      try {
        // Required fields are validated above. Extra internal fields here are
        // fixed empty values, never caller-supplied authority or configuration.
        const result = await run({ token: bearer[1], source: value.source as string,
          challengeId: mode === 'issue' ? '' : value.challengeId as string,
          envelope: mode === 'complete' ? value.envelope as string : '', signal: request.signal });
        if (request.signal.aborted) return reply(408, { status: 'unresolved' });
        return reply(200, result);
      } catch { return reply(503, { status: 'unresolved' }); }
    } catch (error) {
      return error instanceof BodyReadInterrupted ? reply(408, { status: 'unresolved' })
        : reply(400, { error: 'Invalid ownership request' });
    }
  };
}
