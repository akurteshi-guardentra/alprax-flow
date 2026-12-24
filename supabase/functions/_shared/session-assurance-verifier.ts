/** Unwired user-session assurance candidate. No customer/provider/DB capabilities.
 * Composition must use a trusted, project-configured SDK verifier of the EXACT bearer:
 * getClaims must verify its signature (or validate it with that project's Auth service),
 * never decode-only or accept request-supplied JWKS. Both methods must share that project.
 * Captured method references do not freeze mutable SDK internals; composition owns them.
 * getUser identity validation is NOT proof of immediate session/factor revocation.
 */
export interface AssuranceAuthClient {
  getClaims(token: string): Promise<unknown>;
  getUser(token: string): Promise<unknown>;
}
export interface SessionAssuranceContext {
  readonly ownerId: string;
  readonly sessionId: string;
  readonly assurance: 'aal1' | 'aal2';
  readonly expiresAt: number;
}
interface Configuration {
  expectedIssuer: string;
  expectedAudience: 'authenticated';
  trustedActionPolicy: Readonly<Record<string, unknown>> | null;
  nowSeconds?: () => number;
}
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const level = (value: unknown) => value === 'aal1' || value === 'aal2' ? value : null;
function field(value: unknown, key: string): unknown {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  return Object.getOwnPropertyDescriptor(value, key)?.value;
}
const timestamp = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

export function createSessionAssuranceVerifier(client: AssuranceAuthClient, configuration: Configuration) {
  const issuer = configuration.expectedIssuer;
  let parsed: URL;
  try { parsed = new URL(issuer); } catch { throw new Error('Invalid assurance configuration'); }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.search || parsed.hash || parsed.pathname !== '/auth/v1'
    || parsed.href !== issuer || configuration.expectedAudience !== 'authenticated') throw new Error('Invalid assurance configuration');
  const audience = configuration.expectedAudience;
  const getClaims = client.getClaims.bind(client);
  const getUser = client.getUser.bind(client);
  const now = configuration.nowSeconds ?? (() => Math.floor(Date.now() / 1000));
  // Same min-AAL semantics as the pure policy candidate; edge code never imports browser source.
  // No default actions/population/recency policy. Snapshot updates require a new verifier.
  const rules = new Map<string, 'aal1' | 'aal2' | null>();
  if (configuration.trustedActionPolicy && typeof configuration.trustedActionPolicy === 'object' && !Array.isArray(configuration.trustedActionPolicy)) {
    for (const [action, descriptor] of Object.entries(Object.getOwnPropertyDescriptors(configuration.trustedActionPolicy))) rules.set(action, level(descriptor.value));
  }
  return Object.freeze({
    /** Consumers must await this before mapping/reserving/provider effects, then enforce
     * ownership and action permissions separately. Nothing here wires existing handlers.
     */
    async authenticateForAction(token: string, action: string): Promise<SessionAssuranceContext | null> {
      const required = rules.get(action);
      if (!required || typeof token !== 'string' || !token || /\s/.test(token) || token.length > 16384) return null;
      try {
        const result = await getClaims(token);
        if (field(result, 'error') !== null) return null;
        const data = field(result, 'data'); const claims = field(data, 'claims'); const header = field(data, 'header');
        const algorithm = field(header, 'alg');
        if (typeof algorithm !== 'string' || !['ES256', 'RS256', 'HS256'].includes(algorithm)) return null;
        const ownerId = field(claims, 'sub'); const sessionId = field(claims, 'session_id');
        const assurance = level(field(claims, 'aal')); const exp = field(claims, 'exp'); const iat = field(claims, 'iat'); const nbf = field(claims, 'nbf');
        const aud = field(claims, 'aud');
        const audienceMatches = aud === audience || (Array.isArray(aud) && aud.length > 0 && aud.every(value => typeof value === 'string') && aud.includes(audience));
        const anonymous = field(claims, 'is_anonymous');
        if (field(claims, 'iss') !== issuer || !audienceMatches || field(claims, 'role') !== 'authenticated' || (anonymous !== undefined && anonymous !== false)
          || typeof ownerId !== 'string' || !uuid.test(ownerId) || typeof sessionId !== 'string' || !uuid.test(sessionId)
          || !assurance || (required === 'aal2' && assurance !== 'aal2') || !timestamp(exp) || !timestamp(iat) || iat >= exp
          || (nbf !== undefined && (!timestamp(nbf) || nbf >= exp))) return null;
        const validTime = () => { const time = now(); return timestamp(time) && time < exp && iat <= time && (nbf === undefined || (typeof nbf === 'number' && nbf <= time)); };
        if (!validTime()) return null;
        // Claims primitives are captured before awaiting; caller mutation cannot change identity.
        const verified = await getUser(token);
        if (field(verified, 'error') !== null || field(field(field(verified, 'data'), 'user'), 'id') !== ownerId || !validTime()) return null;
        return Object.freeze({ ownerId, sessionId, assurance, expiresAt: exp });
      } catch { throw new Error('Session assurance unavailable'); }
    },
  });
}
