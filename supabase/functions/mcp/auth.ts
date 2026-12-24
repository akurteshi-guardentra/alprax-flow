import { decodeProtectedHeader, errors, jwtVerify, type JWTVerifyGetKey } from 'jose';

export interface McpCaller {
  userId: string;
  token: string;
}

/** The caller's token was refused. The message is safe to return to the caller. */
export class TokenRejected extends Error {}

// Asymmetric only: the shared-secret (HS*) keys Supabase can also use must never verify here.
const ALGORITHMS = ['ES256', 'RS256', 'EdDSA'];
const TOKEN_TYPES = ['JWT', 'at+jwt'];

const nonEmpty = (value: unknown): value is string => typeof value === 'string' && value.trim() !== '';

export function parseBearer(header: string | null): string | null {
  return /^Bearer +([^\s]+)$/i.exec(header?.trim() ?? '')?.[1] ?? null;
}

/**
 * Accept only access tokens Supabase Auth issued to an OAuth client the user approved.
 * An ordinary app session has the same issuer and audience but no client_id, so a
 * copied session token is refused.
 */
export async function verifyCaller(token: string, issuer: string, keys: JWTVerifyGetKey): Promise<McpCaller> {
  let claims;
  try {
    if (!TOKEN_TYPES.includes(decodeProtectedHeader(token).typ ?? '')) throw new TokenRejected('Token type is not accepted');
    ({ payload: claims } = await jwtVerify(token, keys, {
      issuer,
      audience: 'authenticated',
      algorithms: ALGORITHMS,
      requiredClaims: ['sub', 'exp'],
      clockTolerance: 30,
    }));
  } catch (error) {
    if (error instanceof TokenRejected) throw error;
    // Failing to load the signing keys is our fault, not the caller's.
    if (error instanceof errors.JWKSTimeout || error instanceof errors.JWKSInvalid) throw error;
    if (error instanceof errors.JOSEError && error.code !== 'ERR_JOSE_GENERIC') throw new TokenRejected('Invalid access token');
    if (error instanceof TypeError && /Invalid Token|Protected Header/i.test(error.message)) throw new TokenRejected('Invalid access token');
    throw error;
  }
  if (!nonEmpty(claims.sub)) throw new TokenRejected('Token has no subject');
  if (!nonEmpty(claims.client_id)) throw new TokenRejected('Token was not issued to an OAuth client');
  return { userId: claims.sub, token };
}
