import { StrKey } from '@stellar/stellar-sdk';
import { readBody, BodyReadInterrupted } from '../../../supabase/functions/_shared/bounded-json-body.ts';
import type { createStellarReservationRuntime } from './reservation-runtime';

type Runtime = ReturnType<typeof createStellarReservationRuntime>;
function reply(status: number, body: object) {
  return new Response(JSON.stringify(body), { status, headers: {
    'Content-Type': 'application/json', 'Cache-Control': 'no-store',
  } });
}

/** Server-only candidate. Runtime must be the trusted, authenticated composition.
 * No endpoint registration, credentials, CORS grants or Send activation here.
 */
export function createStellarReservationHandler(run: Runtime, bodyTimeoutMs = 10000) {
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
      const fields = ['envelope', 'source', 'destination', 'amount', 'maxFeeStroops'];
      if (Object.keys(value).some(key => !fields.includes(key))
        || fields.some(key => typeof value[key] !== 'string' || !value[key])
        || !StrKey.isValidEd25519PublicKey(value.source as string)
        || !StrKey.isValidEd25519PublicKey(value.destination as string)) {
        throw new Error('Invalid body');
      }
      // Owner, network, evidence and database roles are exclusively server-owned.
      try {
        const result = await run({ token: bearer[1], envelope: value.envelope as string,
          review: { source: value.source as string, destination: value.destination as string,
            amount: value.amount as string, maxFeeStroops: value.maxFeeStroops as string }, signal: request.signal });
        if (request.signal.aborted) return reply(408, { kind: 'recovery-required' });
        return reply(200, result);
      } catch { return reply(503, { kind: 'recovery-required' }); }
    } catch (error) {
      return error instanceof BodyReadInterrupted
        ? reply(408, { kind: 'recovery-required' })
        : reply(400, { error: 'Invalid reservation request' });
    }
  };
}
