/** Recovery UI follows the SDK event, not a URL flag or stored session.
 * PASSWORD_RECOVERY classifies the SDK redirect; it is not cryptographic proof of
 * email provenance. Authority remains the server-verified bearer owner.
 */
export interface RecoverySession {
  access_token: string;
  refresh_token: string;
  expires_at?: number;
  user: { id: string };
}
export interface RecoveryAuthSource {
  onAuthStateChange(callback: (event: string, session: RecoverySession | null) => void): {
    data: { subscription: { unsubscribe(): void } };
  };
}
export interface RecoveryClient {
  initialize(session: RecoverySession): Promise<string>;
  getOwner(): Promise<string>;
  /** True when the account has an authenticator app and its code is still missing. */
  needsCode(): Promise<boolean>;
  /** Takes a code from the app or the recovery code. False for a wrong one. */
  verifyCode(code: string): Promise<boolean>;
  updatePassword(password: string): Promise<string>;
  dispose(): void;
}
/** The server didn't take this password, and nothing else is wrong. */
export class PasswordRefused extends Error {}
export type RecoveryStatus = 'unavailable' | 'captured' | 'checking' | 'code' | 'verifying' | 'ready' | 'updating' | 'success' | 'invalid';
export interface RecoverySnapshot { status: RecoveryStatus; generation: number }
export interface RecoveryLease { verifyCode(code: string): Promise<boolean>; 
  /** 'refused' when only the password was the problem: the link still works. */
  submit(password: string): Promise<boolean | 'refused'>;
  release(): void }

export function createPasswordRecovery(source: RecoveryAuthSource, createClient: () => RecoveryClient, now = Date.now) {
  let generation = 0;
  let snapshot: RecoverySnapshot = { status: 'unavailable', generation };
  let disposed = false;
  let capture: { generation: number; session: RecoverySession; client?: RecoveryClient; preparing: boolean } | null = null;
  let mutationLease: { active: boolean; generation: number } | null = null;
  const listeners = new Set<() => void>();
  const leases = new Set<{ active: boolean; generation: number }>();
  const publish = (status: RecoveryStatus) => {
    snapshot = { status, generation };
    listeners.forEach(listener => listener());
  };
  const hasLease = (epoch: number) => [...leases].some(lease => lease.active && lease.generation === epoch);
  const clear = (status: RecoveryStatus) => {
    capture?.client?.dispose();
    capture = null;
    mutationLease = null;
    generation++;
    publish(status);
  };
  const valid = (candidate: NonNullable<typeof capture>) => !disposed && capture === candidate && hasLease(candidate.generation);
  const prepare = async () => {
    const candidate = capture;
    if (!candidate || candidate.preparing || candidate.client || !valid(candidate)) return;
    candidate.preparing = true;
    publish('checking');
    let client: RecoveryClient | undefined;
    try {
      client = createClient();
      candidate.client = client;
      if (!valid(candidate)) return;
      const owner = await client.initialize(candidate.session);
      if (!valid(candidate)) return;
      if (owner !== candidate.session.user.id || await client.getOwner() !== owner) throw new Error('Recovery owner mismatch');
      if (!valid(candidate)) return;
      const codeMissing = await client.needsCode();
      if (!valid(candidate)) return;
      publish(codeMissing ? 'code' : 'ready');
    } catch {
      if (capture === candidate && !disposed) clear('invalid');
    } finally {
      if (capture !== candidate || !hasLease(candidate.generation)) client?.dispose();
    }
  };
  // Registered synchronously next to shared client construction, before React mounts.
  // Never await an auth operation inside this callback: SDK auth locks may be held.
  const { data: { subscription } } = source.onAuthStateChange((event, session) => {
    if (disposed) return;
    if (event === 'PASSWORD_RECOVERY') {
      clear('unavailable');
      if (!session?.user?.id || !session.access_token || !session.refresh_token
        || !Number.isFinite(session.expires_at) || session.expires_at * 1000 <= now()) {
        publish('invalid'); return;
      }
      capture = { generation, session: {
        access_token: session.access_token, refresh_token: session.refresh_token,
        expires_at: session.expires_at, user: { id: session.user.id },
      }, preparing: false };
      publish('captured');
      queueMicrotask(() => { void prepare(); });
      return;
    }
    if (!capture) return;
    // An initial-session duplicate may follow recovery. It cannot create readiness.
    if (event === 'SIGNED_OUT' || !session || session.user.id !== capture.session.user.id
      || session.access_token !== capture.session.access_token || session.refresh_token !== capture.session.refresh_token) clear('invalid');
  });
  return {
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    acquire(): RecoveryLease {
      const lease = { active: !disposed, generation };
      leases.add(lease);
      queueMicrotask(() => { void prepare(); });
      return {
        async verifyCode(code) {
          const candidate = capture;
          if (!lease.active || !candidate || lease.generation !== candidate.generation
            || !valid(candidate) || snapshot.status !== 'code' || !candidate.client || !code) return false;
          publish('verifying');
          let accepted = false;
          try {
            accepted = await candidate.client.verifyCode(code) && !await candidate.client.needsCode();
          } catch { /* The person can try again while the link is still valid. */ }
          if (!valid(candidate)) return false;
          publish(accepted ? 'ready' : 'code');
          return accepted;
        },
        async submit(password) {
          const candidate = capture;
          if (!lease.active || !candidate || lease.generation !== candidate.generation
            || !valid(candidate) || snapshot.status !== 'ready' || !candidate.client || !password) return false;
          mutationLease = lease;
          publish('updating');
          try {
            const owner = await candidate.client.getOwner();
            if (!lease.active || !valid(candidate) || owner !== candidate.session.user.id) throw new Error('Recovery changed');
            // Only the isolated client's captured principal can be updated. A request
            // already sent cannot be undone by unmount; stale results are suppressed.
            const updatedOwner = await candidate.client.updatePassword(password);
            if (!lease.active || !valid(candidate)) return false;
            if (updatedOwner !== owner) throw new Error('Recovery owner mismatch');
            clear('success');
            return true;
          } catch (reason) {
            if (reason instanceof PasswordRefused && lease.active && valid(candidate)) {
              mutationLease = null;
              publish('ready');
              return 'refused';
            }
            if (lease.active && valid(candidate)) clear('invalid');
            return false;
          }
        },
        release() {
          lease.active = false;
          leases.delete(lease);
          // A pending mutation belongs to this lease; another mount cannot adopt it.
          if (mutationLease === lease) clear('invalid');
          // Immediate lease revocation blocks retained callbacks. Defer capability
          // disposal one microtask so StrictMode's immediate replay can retain it.
          queueMicrotask(() => {
            if (!disposed && capture?.generation === lease.generation && !hasLease(lease.generation)) clear('invalid');
          });
        },
      };
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      subscription.unsubscribe();
      leases.forEach(lease => { lease.active = false; }); leases.clear();
      clear('invalid'); listeners.clear();
    },
  };
}
