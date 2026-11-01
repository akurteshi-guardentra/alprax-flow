/** C-MFA-TRANSITION-01A: uninstalled isolated upgrade lifetime candidate only.
 * No shared SDK mutation, persistence, auth event observation or UI activation.
 * The caller must externally verify origins/results and feed EVERY auth transition,
 * including same-session refresh, logout, cross-tab changes and errors.
 * Disposing invalidates authority; it cannot cancel dispatched Auth requests or erase
 * references retained by an unsettled promise. No real SDK publication is implemented.
 */
export interface UpgradeSession {
  readonly ownerId: string;
  readonly sessionId: string;
  readonly accessToken: string;
  readonly refreshToken: string;
  readonly assurance: 'aal1' | 'aal2';
}
export interface IsolatedUpgradeClient {
  initialize(): Promise<void>;
  verifyChallenge(factorId: string, code: string): Promise<unknown>;
  dispose(): void;
}
export interface UpgradeDependencies {
  // Must create a new nonpersisting client bound only to this copied capability.
  createClient(origin: Readonly<UpgradeSession>): IsolatedUpgradeClient;
  // Must validate the result's actual bearer using the intended Auth service/verifier.
  // A raw MFA response/boolean, decoded JWT or local shape check does not qualify.
  verifyResult(untrustedResult: unknown): Promise<unknown>;
}
interface LeaseState { active: boolean; generation: number }
interface Operation { lease: LeaseState; client?: IsolatedUpgradeClient; disposed: boolean }
export interface UpgradeSnapshot {
  readonly status: 'unavailable' | 'ready' | 'upgrading' | 'failed';
  readonly generation: number;
  readonly ownerId: string | null;
  readonly sessionId: string | null;
  readonly assurance: 'aal1' | 'aal2' | null;
}
const text = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.trim() === value;
function copySession(input: unknown): Readonly<UpgradeSession> | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const fields = Object.getOwnPropertyDescriptors(input);
  const ownerId = fields.ownerId?.value; const sessionId = fields.sessionId?.value;
  const accessToken = fields.accessToken?.value; const refreshToken = fields.refreshToken?.value; const assurance = fields.assurance?.value;
  if (!text(ownerId) || !text(sessionId) || !text(accessToken) || !text(refreshToken) || (assurance !== 'aal1' && assurance !== 'aal2')) return null;
  return Object.freeze({ ownerId, sessionId, accessToken, refreshToken, assurance });
}

export function createIsolatedUpgradeLifecycle(dependencies: UpgradeDependencies) {
  const createClient = dependencies.createClient.bind(dependencies);
  const verifyResult = dependencies.verifyResult.bind(dependencies);
  let origin: Readonly<UpgradeSession> | null = null;
  let generation = 0;
  let closed = false;
  let pending: Operation | null = null;
  let status: UpgradeSnapshot['status'] = 'unavailable';
  const leases = new Set<LeaseState>();
  const usedClients = new WeakSet<IsolatedUpgradeClient>();
  const clearLeases = () => { for (const lease of leases) lease.active = false; leases.clear(); };
  const disposeOperation = (operation: Operation) => {
    if (!operation.client || operation.disposed) return;
    operation.disposed = true;
    try { operation.client.dispose(); }
    catch { closed = true; origin = null; generation++; clearLeases(); status = 'unavailable'; }
  };
  const current = (operation: Operation) => !closed && pending === operation && operation.lease.active && operation.lease.generation === generation && origin !== null;
  return Object.freeze({
    getSnapshot(): UpgradeSnapshot {
      return Object.freeze({ status, generation, ownerId: origin?.ownerId ?? null, sessionId: origin?.sessionId ?? null, assurance: origin?.assurance ?? null });
    },
    /** This stores only an EXTERNALLY verified origin. Call null on logout/error.
     * No byte-identical token/owner ABA can revive an older lease. */
    replaceVerifiedOrigin(input: unknown) {
      if (closed) return;
      const transition = ++generation; clearLeases(); origin = null; status = 'unavailable';
      if (pending) disposeOperation(pending);
      if (closed || generation !== transition) return;
      let candidate: Readonly<UpgradeSession> | null;
      try { candidate = copySession(input); } catch { candidate = null; }
      if (closed || generation !== transition) return;
      origin = candidate; status = origin ? 'ready' : 'unavailable';
    },
    acquire() {
      const lease: LeaseState = { active: !closed && origin !== null, generation };
      if (lease.active) leases.add(lease);
      return Object.freeze({
        release() {
          lease.active = false; leases.delete(lease);
          if (pending?.lease === lease) { disposeOperation(pending); if (!closed) status = origin ? 'ready' : 'unavailable'; }
        },
        async upgrade(factorId: string, code: string): Promise<boolean> {
          if (closed || !lease.active || lease.generation !== generation || !origin || pending || !text(factorId) || !text(code)) return false;
          const captured = origin;
          const operation: Operation = { lease, disposed: false }; pending = operation; status = 'upgrading';
          try {
            const client = createClient(captured);
            if (usedClients.has(client)) throw new Error('An isolated client cannot be reused');
            usedClients.add(client); operation.client = client;
            if (!current(operation)) return false;
            await client.initialize(); if (!current(operation)) return false;
            const untrusted = await client.verifyChallenge(factorId, code); if (!current(operation)) return false;
            const verified = copySession(await verifyResult(untrusted)); if (!current(operation)) return false;
            if (!verified || verified.ownerId !== captured.ownerId || verified.sessionId !== captured.sessionId || verified.assurance !== 'aal2') throw new Error('Upgrade identity mismatch');
            // Dispose before synchronous compare/adopt. No asynchronous shared setSession here.
            disposeOperation(operation); if (!current(operation)) return false;
            origin = verified; generation++; clearLeases(); status = 'ready';
            return true;
          } catch { if (current(operation)) status = 'failed'; return false; }
          finally {
            disposeOperation(operation);
            if (pending === operation) pending = null;
          }
        },
      });
    },
    dispose() {
      if (closed) return;
      closed = true; generation++; clearLeases(); origin = null; status = 'unavailable';
      if (pending) disposeOperation(pending);
    },
  });
}
