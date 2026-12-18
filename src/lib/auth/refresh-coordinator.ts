import type { UpgradeSession } from './auth-transition';
import type { createSessionAuthorityStore } from './session-authority-store';
type Store = Pick<ReturnType<typeof createSessionAuthorityStore>, 'read' | 'beginFrom' | 'publish'>;
/** Unwired candidate. Every writer must share the durable store; legacy SDKs do not.
 * A failed/ambiguous refresh leaves authority pending and requires recovery.
 * Never retry a consumed refresh credential automatically.
 */
export function createRefreshCoordinator(store: Store, refresh: (session: Readonly<UpgradeSession>) => Promise<unknown>, verify: (raw: unknown) => Promise<UpgradeSession>) {
  let pending: Promise<boolean> | null = null;
  const run = async () => {
    try {
      const observed = await store.read();
      if (observed.phase !== 'ready' || !observed.session) return false;
      const origin = Object.freeze({ ...observed.session });
      const lease = await store.beginFrom({ epoch: observed.epoch, generation: observed.generation, ownerId: origin.ownerId, sessionId: origin.sessionId });
      if (!lease) return false;
      const result = await verify(await refresh(origin));
      // Refresh cannot change owner, session identity or authentication assurance.
      if (result.ownerId !== origin.ownerId || result.sessionId !== origin.sessionId || result.assurance !== origin.assurance) return false;
      return await store.publish(lease, result);
    } catch { return false; }
  };
  return Object.freeze({ refresh() {
    if (pending) return pending;
    pending = run().finally(() => { pending = null; });
    return pending;
  } });
}
