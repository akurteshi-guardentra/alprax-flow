import { readBody, BodyReadInterrupted } from '../../../supabase/functions/_shared/bounded-json-body.ts';
import type { createStellarRecoveryRuntime } from './recovery-runtime';

type Runtime = ReturnType<typeof createStellarRecoveryRuntime>;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function reply(status: number, body: object) {
  return new Response(JSON.stringify(body), { status, headers: {
    'Content-Type': 'application/json', 'Cache-Control': 'no-store',
  } });
}

/** Server-only candidate. Runtime must be the trusted, authenticated composition.
 * No endpoint registration, credentials, CORS grants or Send activation here.
 */
export function createStellarRecoveryHandler(run: Runtime, bodyTimeoutMs = 10000) {
  if (!Number.isInteger(bodyTimeoutMs) || bodyTimeoutMs < 1 || bodyTimeoutMs > 30000) {
    throw new Error('Invalid body timeout');
  }
  return async (request: Request): Promise<Response> => {
    if (request.method !== 'POST') {
      const response = reply(405, { error: 'Method not allowed' });
      response.headers.set('Allow', 'POST');
      return response;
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
      if (Object.keys(value).some(key => !['source', 'attemptId', 'hash'].includes(key))
        || typeof value.source !== 'string' || !/^G[A-Z2-7]{55}$/.test(value.source)
        || ('attemptId' in value && (typeof value.attemptId !== 'string' || !uuid.test(value.attemptId)))
        || ('hash' in value && (typeof value.hash !== 'string' || !/^[a-f0-9]{64}$/.test(value.hash)))) {
        throw new Error('Invalid body');
      }
      // Owner, network, evidence and database roles are exclusively server-owned.
      try {
        const result = await run({ token: bearer[1], source: value.source,
          attemptId: value.attemptId as string | undefined, hash: value.hash as string | undefined, signal: request.signal });
        if (request.signal.aborted) return reply(408, { status: 'unresolved' });
        return reply(200, result);
      } catch { return reply(503, { status: 'unresolved' }); }
    } catch (error) {
      return error instanceof BodyReadInterrupted
        ? reply(408, { status: 'unresolved' })
        : reply(400, { error: 'Invalid recovery request' });
    }
  };
}
