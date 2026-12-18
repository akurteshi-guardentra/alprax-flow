import type { UpgradeDependencies, UpgradeSession } from './auth-transition';

export interface PrivateMfaSdk {
  initialize(): Promise<unknown>;
  stopAutoRefresh(): Promise<void>;
  setSession(session: { access_token: string; refresh_token: string }): Promise<{ data: { session: unknown }; error: unknown }>;
  mfa: {
    challenge(input: { factorId: string }): Promise<{ data: unknown; error: unknown }>;
    verify(input: { factorId: string; challengeId: string; code: string }): Promise<{ data: unknown; error: unknown }>;
  };
}
export interface PrivateMfaOptions {
  readonly storageKey: string;
  readonly persistSession: false;
  readonly autoRefreshToken: false;
  readonly detectSessionInUrl: false;
}
interface Dependencies {
  // Trusted, fixed-project composition must honor these options and return a new
  // SDK instance. No user-controlled endpoint, shared storage or client is allowed.
  createSdk(options: PrivateMfaOptions): PrivateMfaSdk;
  // Authenticate the actual bearer and return verified owner/session/credentials.
  // Decoding a JWT or trusting the raw MFA response is not verification.
  verifySession(raw: unknown): Promise<unknown>;
}
const unavailable = () => new Error('Private authentication operation unavailable');
function copiedSession(value: unknown): Readonly<UpgradeSession> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw unavailable();
  const fields = Object.getOwnPropertyDescriptors(value);
  const ownerId = fields.ownerId?.value; const sessionId = fields.sessionId?.value;
  const accessToken = fields.accessToken?.value; const refreshToken = fields.refreshToken?.value; const assurance = fields.assurance?.value;
  const text = (input: unknown): input is string => typeof input === 'string' && input.length > 0 && input.trim() === input;
  if (!text(ownerId) || !text(sessionId) || !text(accessToken) || !text(refreshToken) || (assurance !== 'aal1' && assurance !== 'aal2')) throw unavailable();
  return Object.freeze({ ownerId, sessionId, accessToken, refreshToken, assurance });
}
async function prepare(sdk: PrivateMfaSdk) {
  try { await sdk.initialize(); } finally { await sdk.stopAutoRefresh(); }
}
/** Unwired internal capability adapter. No app/client construction or adoption.
 * autoRefreshToken:false does NOT prohibit on-demand refresh during setSession.
 * SDK 2.103.2 stopAutoRefresh removes its visibility callback and refresh timer;
 * it does not cancel requests, clear SDK memory or prove refresh-token exclusivity.
 * No subscriptions are registered here. The controller owns final result/CAS checks.
 */
export function createPrivateSdkUpgradeDependencies(dependencies: Dependencies): UpgradeDependencies {
  const factory = dependencies.createSdk.bind(dependencies); const verify = dependencies.verifySession.bind(dependencies);
  const used = new WeakSet<PrivateMfaSdk>();
  return Object.freeze({
    async verifyResult(raw: unknown) {
      try { return copiedSession(await verify(raw)); } catch { throw unavailable(); }
    },
    createClient(input: Readonly<UpgradeSession>) {
      let origin: Readonly<UpgradeSession> | null; let sdk: PrivateMfaSdk | null;
      try {
        origin = copiedSession(input);
        sdk = factory(Object.freeze({ storageKey: `alprax-private-mfa-${crypto.randomUUID()}`, persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }));
        if (used.has(sdk)) throw unavailable();
        used.add(sdk);
      } catch { throw unavailable(); }
      let disposed = false; let initialized = false; let challengeStarted = false; let initializing: Promise<void> | undefined;
      const ready = prepare(sdk); void ready.catch(() => {});
      const current = () => { if (disposed || !origin || !sdk) throw unavailable(); };
      const dispose = () => {
        if (disposed) return;
        disposed = true; origin = null;
        const owned = sdk; sdk = null;
        // Wait for initialization to finish adding visibility resources, including
        // its failure path, before the one disposal cleanup attempt. Contain errors.
        void ready.catch(() => {}).then(() => owned?.stopAutoRefresh()).catch(() => {});
      };
      return Object.freeze({
        initialize(): Promise<void> {
          try { current(); } catch { return Promise.reject(unavailable()); }
          if (initializing) return initializing;
          initializing = (async () => {
            try {
              await ready; current();
              const captured = origin!; const client = sdk!;
              const result = await client.setSession({ access_token: captured.accessToken, refresh_token: captured.refreshToken }); current();
              if (result.error || !result.data.session) throw unavailable();
              const checked = copiedSession(await verify(result.data.session)); current();
              if (checked.ownerId !== captured.ownerId || checked.sessionId !== captured.sessionId) throw unavailable();
              initialized = true;
            } catch { dispose(); throw unavailable(); }
          })();
          return initializing;
        },
        async verifyChallenge(factorId: string, code: string) {
          try {
            current();
            if (!initialized || challengeStarted || typeof factorId !== 'string' || !factorId.trim() || typeof code !== 'string' || !code.trim()) throw unavailable();
            challengeStarted = true;
            const client = sdk!;
            const challenge = await client.mfa.challenge({ factorId }); current();
            const id = challenge.data && typeof challenge.data === 'object' ? Object.getOwnPropertyDescriptor(challenge.data, 'id')?.value : undefined;
            current();
            if (challenge.error || typeof id !== 'string' || !id.trim()) throw unavailable();
            const result = await client.mfa.verify({ factorId, challengeId: id, code }); current();
            if (result.error || !result.data) throw unavailable();
            return result.data;
          } catch { dispose(); throw unavailable(); }
        },
        dispose,
      });
    },
  });
}
