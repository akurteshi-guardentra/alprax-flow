import type { UpgradeDependencies, UpgradeSession, IsolatedUpgradeClient } from './auth-transition';
import type { createSessionAuthorityStore } from './session-authority-store';

type Store = Pick<ReturnType<typeof createSessionAuthorityStore>, 'read' | 'beginFrom' | 'publish' | 'invalidate' | 'close'>;
/** Unwired candidate only. Store and verifier are trusted injected capabilities.
 * Verification must authenticate the actual returned bearer, not decode a response.
 * No shared SDK publication, automatic auth observation or cross-tab exclusion of
 * already-dispatched Auth effects is implemented. The controller owns its store.
 */
export function createAuthorityUpgradeController(store: Store, dependencies: UpgradeDependencies) {
  const read = store.read.bind(store); const begin = store.beginFrom.bind(store); const publish = store.publish.bind(store);
  const invalidate = store.invalidate.bind(store); const closeStore = store.close.bind(store);
  const createClient = dependencies.createClient.bind(dependencies); const verify = dependencies.verifyResult.bind(dependencies);
  let generation = 0; let closed = false; let invalidating = 0;
  let pending: { generation: number; client?: IsolatedUpgradeClient; disposed: boolean } | null = null;
  const used = new WeakSet<IsolatedUpgradeClient>();
  let storeCleanupAttempted = false;
  const cleanupStore = () => {
    if (storeCleanupAttempted) return;
    storeCleanupAttempted = true;
    try { closeStore(); } catch { /* Closed locally; cleanup cannot certify durable invalidation. */ }
  };
  const dispose = (operation: NonNullable<typeof pending>) => {
    if (!operation.client || operation.disposed) return;
    operation.disposed = true;
    try { operation.client.dispose(); } catch { closed = true; generation++; cleanupStore(); }
  };
  return Object.freeze({
    async upgrade(factorId: string, code: string): Promise<boolean> {
      if (closed || invalidating || pending || typeof factorId !== 'string' || typeof code !== 'string' || !factorId.trim() || !code.trim()) return false;
      const operation = { generation, disposed: false, client: undefined as IsolatedUpgradeClient | undefined };
      pending = operation;
      const current = () => !closed && !invalidating && pending === operation && generation === operation.generation;
      try {
        const observed = await read();
        if (!current() || observed.phase !== 'ready' || !observed.session) return false;
        const origin = Object.freeze({ ...observed.session });
        const lease = await begin({ epoch: observed.epoch, generation: observed.generation, ownerId: origin.ownerId, sessionId: origin.sessionId });
        if (!lease || !current()) return false;
        const client = createClient(origin); operation.client = client;
        if (used.has(client)) { operation.disposed = true; return false; }
        used.add(client);
        if (!current()) return false;
        await client.initialize(); if (!current()) return false;
        const response = await client.verifyChallenge(factorId, code); if (!current()) return false;
        const verified = await verify(response); if (!current()) return false;
        const result = copyVerified(verified);
        if (!current() || !result || result.ownerId !== origin.ownerId || result.sessionId !== origin.sessionId || result.assurance !== 'aal2') return false;
        // Disposal can synchronously trigger logout/close; finish it before adoption.
        dispose(operation); if (!current()) return false;
        if (!await publish(lease, result) || !current()) return false;
        const latest = await read();
        return current() && latest.phase === 'ready' && latest.epoch === lease.epoch && latest.generation === lease.generation
          && latest.session?.ownerId === result.ownerId && latest.session.sessionId === result.sessionId;
      } catch { return false; }
      finally { dispose(operation); if (pending === operation) pending = null; }
    },
    async logout(): Promise<boolean> {
      if (closed) return false;
      generation++; invalidating++;
      try { if (pending) dispose(pending); if (closed) return false; await invalidate(); return !closed; }
      catch { closed = true; generation++; cleanupStore(); return false; }
      finally { invalidating--; }
    },
    /** Local resource disposal, not logout/revocation or cancellation of committed
     * transactions. Call and await logout() for a durable tombstone. */
    close() { if (closed) return; closed = true; generation++; if (pending) dispose(pending); cleanupStore(); },
  });
}

function copyVerified(value: unknown): Readonly<UpgradeSession> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const fields = Object.getOwnPropertyDescriptors(value);
  const { ownerId, sessionId, accessToken, refreshToken, assurance } = Object.fromEntries(Object.entries(fields).map(([key, descriptor]) => [key, descriptor.value]));
  const text = (input: unknown): input is string => typeof input === 'string' && input.length > 0 && input.trim() === input;
  if (!text(ownerId) || !text(sessionId) || !text(accessToken) || !text(refreshToken) || (assurance !== 'aal1' && assurance !== 'aal2')) return null;
  return Object.freeze({ ownerId, sessionId, accessToken, refreshToken, assurance });
}
