/** Browser-local recovery aid. Not server authorization or cross-device exclusion. */
export interface StellarAttempt {
  hash: string;
  source: string;
  destination: string;
  amount: string;
  network: string;
}

type JournalDependencies = {
  storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
  locks: Pick<LockManager, 'request'>;
  /** Must reject a changed/logout session; authenticated ownership is caller-bound. */
  assertOwner: () => Promise<void>;
  assertCurrentOwner: () => void;
};

/** One unresolved attempt per owner/source. It is released only with the server's
 * final outcome for the same hash: missing evidence never allows a replacement.
 */
export function createStellarAttemptJournal(ownerId: string, source: string, deps: JournalDependencies) {
  if (!ownerId || !/^G[A-Z2-7]{55}$/.test(source)) throw new Error('Invalid attempt scope');
  const key = `alprax:stellar:testnet:attempt:${encodeURIComponent(ownerId)}:${source}`;
  const receiptKey = `${key}:receipt`;
  const validReceipt = (value: { hash: string; attemptId: string }) => {
    if (typeof value.hash !== 'string' || typeof value.attemptId !== 'string'
      || !/^[a-f0-9]{64}$/.test(value.hash)
      || !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(value.attemptId)) {
      throw new Error('Attempt receipt unavailable');
    }
  };
  const parse = (raw: string): StellarAttempt => {
    const record = JSON.parse(raw);
    if (record?.version !== 1 || record.ownerId !== ownerId || record.source !== source
      || typeof record.hash !== 'string' || !/^[a-f0-9]{64}$/.test(record.hash)
      || typeof record.destination !== 'string' || !/^G[A-Z2-7]{55}$/.test(record.destination)
      || typeof record.amount !== 'string' || record.amount.length > 20 || !/^(0|[1-9]\d*)(\.\d{1,7})?$/.test(record.amount)
      || record.network !== 'Test SDF Network ; September 2015') throw new Error('Attempt recovery unavailable');
    const [whole, fraction = ''] = record.amount.split('.');
    const stroops = BigInt(whole) * 10000000n + BigInt(fraction.padEnd(7, '0'));
    if (stroops <= 0n || stroops > 9223372036854775807n) throw new Error('Attempt recovery unavailable');
    return { hash: record.hash, source, destination: record.destination, amount: record.amount, network: record.network };
  };
  return {
    /** Call only with a final server outcome for this exact hash. Another tab that
     * still holds the attempt fails its guard, so it can't sign or submit it. */
    async release(hash: string): Promise<void> {
      await deps.assertOwner();
      if (!deps.locks?.request) throw new Error('Safe payment coordination unavailable');
      await deps.locks.request(key, { mode: 'exclusive' }, async () => {
        await deps.assertOwner();
        deps.assertCurrentOwner();
        const raw = deps.storage.getItem(key);
        if (raw === null) return;
        if (parse(raw).hash !== hash) throw new Error('Attempt release mismatch');
        deps.storage.removeItem(receiptKey);
        deps.storage.removeItem(key);
      });
    },
    /** Recovery hint only: server must verify ownership and exact ledger intent.
     * A separate record preserves the immutable pre-signing journal guard.
     */
    async retainReceipt(receipt: { hash: string; attemptId: string }): Promise<void> {
      const saved = { hash: receipt.hash, attemptId: receipt.attemptId };
      validReceipt(saved);
      await deps.assertOwner();
      if (!deps.locks?.request) throw new Error('Safe payment coordination unavailable');
      await deps.locks.request(key, { mode: 'exclusive' }, async () => {
        await deps.assertOwner();
        deps.assertCurrentOwner();
        const attemptRaw = deps.storage.getItem(key);
        if (attemptRaw === null || parse(attemptRaw).hash !== saved.hash) throw new Error('Attempt receipt mismatch');
        const raw = JSON.stringify({ version: 1, ownerId, source, attemptRaw, ...saved });
        const previous = deps.storage.getItem(receiptKey);
        if (previous !== null && previous !== raw) throw new Error('Attempt receipt changed');
        deps.storage.setItem(receiptKey, raw);
        await deps.assertOwner();
        deps.assertCurrentOwner();
        if (deps.storage.getItem(key) !== attemptRaw || deps.storage.getItem(receiptKey) !== raw) {
          throw new Error('Attempt receipt changed');
        }
      });
    },
    async readReceipt(): Promise<Readonly<{ hash: string; attemptId: string }> | null> {
      await deps.assertOwner();
      deps.assertCurrentOwner();
      const attemptRaw = deps.storage.getItem(key);
      const raw = deps.storage.getItem(receiptKey);
      let receipt: { hash: string; attemptId: string } | null = null;
      if (raw !== null) {
        const record = JSON.parse(raw);
        if (attemptRaw === null || record?.version !== 1 || record.ownerId !== ownerId
          || record.source !== source || record.attemptRaw !== attemptRaw
          || record.hash !== parse(attemptRaw).hash) throw new Error('Attempt receipt mismatch');
        validReceipt(record);
        receipt = Object.freeze({ hash: record.hash, attemptId: record.attemptId });
      }
      await deps.assertOwner();
      deps.assertCurrentOwner();
      if (deps.storage.getItem(key) !== attemptRaw || deps.storage.getItem(receiptKey) !== raw) {
        throw new Error('Attempt receipt changed');
      }
      return receipt;
    },
    async read(): Promise<StellarAttempt | null> {
      await deps.assertOwner();
      const raw = deps.storage.getItem(key);
      const attempt = raw === null ? null : parse(raw);
      await deps.assertOwner();
      deps.assertCurrentOwner();
      // Another tab may reserve or replace a record during the owner check.
      // Never publish a stale identity (or a stale empty result).
      if (deps.storage.getItem(key) !== raw) throw new Error('Attempt recovery changed');
      return attempt;
    },
    async reserve(attempt: StellarAttempt): Promise<() => void> {
      // Snapshot all allowlisted fields before the first await; no keys or XDR.
      const record = { version: 1, ownerId, hash: attempt.hash, source: attempt.source,
        destination: attempt.destination, amount: attempt.amount, network: attempt.network };
      const raw = JSON.stringify(record);
      parse(raw);
      await deps.assertOwner();
      if (!deps.locks?.request) throw new Error('Safe payment coordination unavailable');
      await deps.locks.request(key, { mode: 'exclusive' }, async () => {
        await deps.assertOwner();
        // Even the same hash cannot be resubmitted by another caller.
        if (deps.storage.getItem(key) !== null) throw new Error('Existing payment requires reconciliation');
        deps.storage.setItem(key, raw);
        if (deps.storage.getItem(key) !== raw) throw new Error('Attempt persistence unavailable');
        await deps.assertOwner();
      });
      return () => {
        deps.assertCurrentOwner();
        // Recheck at each signing/submission boundary, after asynchronous owner
        // checks have finished. A removed or replaced reservation is not safe.
        if (deps.storage.getItem(key) !== raw) throw new Error('Attempt persistence unavailable');
      };
    },
  };
}
