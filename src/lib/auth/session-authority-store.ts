import type { UpgradeSession } from './auth-transition';

/** Unwired transactional storage candidate. Callers must supply externally verified
 * sessions and enforce expiry, ownership and permissions at use. Stored credentials
 * are for a trusted controller only, never UI snapshots/logs. Same-origin malicious
 * code is outside this ordering boundary; nonce shape is not authentication proof.
 */
export interface AuthorityLease { readonly epoch: string; readonly generation: number; readonly nonce: string }
export interface ReadyAuthorityIdentity { readonly epoch: string; readonly generation: number; readonly ownerId: string; readonly sessionId: string }
export interface AuthorityRecord {
  readonly epoch: string;
  readonly generation: number;
  readonly phase: 'empty' | 'pending' | 'ready';
  readonly nonce: string | null;
  readonly session: Readonly<UpgradeSession> | null;
}
interface Options { databaseName: string; indexedDB: IDBFactory; timeoutMs?: number; nonce?: () => string }
const unavailable = () => new Error('Session authority store unavailable');
const nonempty = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.trim() === value;
function field(value: unknown, key: string): unknown {
  return value && typeof value === 'object' && !Array.isArray(value) ? Object.getOwnPropertyDescriptor(value, key)?.value : undefined;
}
function sessionCopy(value: unknown): Readonly<UpgradeSession> {
  const ownerId = field(value, 'ownerId'); const sessionId = field(value, 'sessionId'); const accessToken = field(value, 'accessToken'); const refreshToken = field(value, 'refreshToken'); const assurance = field(value, 'assurance');
  if (!nonempty(ownerId) || !nonempty(sessionId) || !nonempty(accessToken) || !nonempty(refreshToken) || (assurance !== 'aal1' && assurance !== 'aal2')) throw unavailable();
  return Object.freeze({ ownerId, sessionId, accessToken, refreshToken, assurance });
}
function recordCopy(value: unknown): AuthorityRecord {
  const epoch = field(value, 'epoch'); const generation = field(value, 'generation'); const phase = field(value, 'phase'); const nonce = field(value, 'nonce'); const session = field(value, 'session');
  if (!nonempty(epoch) || typeof generation !== 'number' || !Number.isSafeInteger(generation) || generation < 0
    || (phase !== 'empty' && phase !== 'pending' && phase !== 'ready') || (phase === 'pending' ? !nonempty(nonce) : nonce !== null)
    || (phase !== 'ready' && session !== null)) throw unavailable();
  return Object.freeze({ epoch, generation, phase, nonce: phase === 'pending' ? nonce as string : null, session: phase === 'ready' ? sessionCopy(session) : null });
}

export function createSessionAuthorityStore(options: Options) {
  const { databaseName, indexedDB } = options;
  const timeoutMs = options.timeoutMs ?? 10000;
  if (!/^alprax-auth-[a-zA-Z0-9-]{1,80}$/.test(databaseName) || !Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 30000) throw unavailable();
  // Production composition must retain fresh random UUIDs; deterministic injection is for tests.
  const nonceFactory = options.nonce ?? (() => globalThis.crypto.randomUUID());
  const freshNonce = () => { const nonce = nonceFactory(); if (!nonempty(nonce)) throw unavailable(); return nonce; };
  let closed = false;
  let connection: IDBDatabase | null = null;
  let opening: Promise<IDBDatabase> | null = null;
  const cancellations = new Set<() => void>();
  // Resource disposal is not logout or revocation: use invalidate() for a durable
  // tombstone. Rejection during close cannot undo a transaction already committed
  // before its completion callback was delivered.
  function close() {
    if (closed) return;
    closed = true;
    for (const cancel of [...cancellations]) cancel();
    connection?.close(); connection = null;
  }
  function open(): Promise<IDBDatabase> {
    if (closed) return Promise.reject(unavailable());
    if (connection) return Promise.resolve(connection);
    if (opening) return opening;
    opening = new Promise<IDBDatabase>((resolve, reject) => {
      let request: IDBOpenDBRequest; let settled = false;
      const finishFailure = () => { if (settled) return; settled = true; clearTimeout(timer); cancellations.delete(finishFailure); reject(unavailable()); };
      const timer = setTimeout(finishFailure, timeoutMs); cancellations.add(finishFailure);
      try { request = indexedDB.open(databaseName, 1); } catch { finishFailure(); return; }
      request.onblocked = finishFailure; request.onerror = finishFailure;
      request.onupgradeneeded = () => {
        if (settled || closed) { request.transaction?.abort(); return; }
        try {
          const store = request.result.createObjectStore('authority');
          store.put({ epoch: freshNonce(), generation: 0, phase: 'empty', nonce: null, session: null }, 'current');
        } catch { request.transaction?.abort(); finishFailure(); }
      };
      request.onsuccess = () => {
        if (settled || closed) { request.result.close(); return; }
        settled = true; clearTimeout(timer); cancellations.delete(finishFailure);
        connection = request.result; connection.onversionchange = close; connection.onclose = close;
        resolve(connection);
      };
    }).catch(error => { opening = null; throw error; });
    return opening;
  }
  async function transaction<T>(mode: IDBTransactionMode, operation: (value: AuthorityRecord, store: IDBObjectStore) => T): Promise<T> {
    const db = await open();
    if (closed) throw unavailable();
    return new Promise<T>((resolve, reject) => {
      let tx: IDBTransaction; let settled = false; let result: T;
      const cancel = () => { if (settled) return; try { tx?.abort(); } catch { /* Already completed/aborted. */ } fail(); };
      const cleanup = () => { clearTimeout(timer); cancellations.delete(cancel); };
      const fail = () => { if (!settled) { settled = true; cleanup(); reject(unavailable()); } };
      const timer = setTimeout(cancel, timeoutMs); cancellations.add(cancel);
      try {
        tx = db.transaction('authority', mode);
        tx.onabort = fail; tx.onerror = fail;
        tx.oncomplete = () => { if (settled) return; settled = true; cleanup(); resolve(result); };
        const store = tx.objectStore('authority'); const request = store.get('current');
        request.onsuccess = () => { if (settled) return; try { result = operation(recordCopy(request.result), store); } catch { cancel(); } };
        request.onerror = cancel;
      } catch { cancel(); }
    });
  }
  return Object.freeze({
    close,
    read: () => transaction('readonly', record => record),
    /** Upgrade initiation must compare the previously observed ready identity in
     * the same transaction that removes it. No stale read may restart an old owner. */
    beginFrom: (identity: ReadyAuthorityIdentity) => {
      const expected = { epoch: field(identity, 'epoch'), generation: field(identity, 'generation'), ownerId: field(identity, 'ownerId'), sessionId: field(identity, 'sessionId') };
      const nonce = freshNonce();
      return transaction('readwrite', (record, store): AuthorityLease | null => {
        if (record.phase !== 'ready' || record.epoch !== expected.epoch || record.generation !== expected.generation
          || record.session?.ownerId !== expected.ownerId || record.session.sessionId !== expected.sessionId) return null;
        if (record.generation === Number.MAX_SAFE_INTEGER) throw unavailable();
        const generation = record.generation + 1;
        store.put({ epoch: record.epoch, generation, phase: 'pending', nonce, session: null }, 'current');
        return Object.freeze({ epoch: record.epoch, generation, nonce });
      });
    },
    beginTransition: () => {
      const nonce = freshNonce();
      return transaction('readwrite', (record, store) => {
        if (record.generation === Number.MAX_SAFE_INTEGER) throw unavailable();
        const generation = record.generation + 1;
        store.put({ epoch: record.epoch, generation, phase: 'pending', nonce, session: null }, 'current');
        return Object.freeze({ epoch: record.epoch, generation, nonce });
      });
    },
    invalidate: () => transaction('readwrite', (record, store) => {
      if (record.generation === Number.MAX_SAFE_INTEGER) throw unavailable();
      store.put({ epoch: record.epoch, generation: record.generation + 1, phase: 'empty', nonce: null, session: null }, 'current');
    }),
    publish: (lease: AuthorityLease, verifiedSession: unknown) => {
      // Copy before the asynchronous open/read; later caller mutation cannot redirect a write.
      const expected = { epoch: field(lease, 'epoch'), generation: field(lease, 'generation'), nonce: field(lease, 'nonce') };
      const session = sessionCopy(verifiedSession);
      return transaction('readwrite', (record, store) => {
        if (record.phase !== 'pending' || record.epoch !== expected.epoch || record.generation !== expected.generation || record.nonce !== expected.nonce) return false;
        store.put({ ...record, phase: 'ready', nonce: null, session }, 'current');
        return true;
      });
    },
  });
}
