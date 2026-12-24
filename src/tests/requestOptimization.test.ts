import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => { vi.useFakeTimers(); });
vi.mock('@/utils/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
import { requestDeduplicator } from '@/utils/request-optimization';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

beforeEach(() => {
  requestDeduplicator.clear();
  vi.clearAllMocks();
});
afterAll(() => {
  requestDeduplicator.clear();
  vi.clearAllTimers();
  vi.useRealTimers();
});

describe('request deduplication cleanup ownership', () => {
  it.each(['resolve', 'reject'] as const)('keeps a replacement pending after an older request %ss', async settlement => {
    const old = deferred<string>();
    const replacement = deferred<string>();
    const first = requestDeduplicator.deduplicate('same-key', () => old.promise);
    // Attach a handler before rejecting the older request; no unhandled rejection.
    const oldOutcome = first.catch(error => error);
    requestDeduplicator.clear();
    const second = requestDeduplicator.deduplicate('same-key', () => replacement.promise);

    if (settlement === 'resolve') old.resolve('old');
    else old.reject(new Error('old request failed'));
    await oldOutcome;

    const unexpectedRequest = vi.fn(async () => 'unexpected third request');
    const third = requestDeduplicator.deduplicate('same-key', unexpectedRequest);
    expect(unexpectedRequest).not.toHaveBeenCalled();
    replacement.resolve('replacement');
    expect(await second).toBe('replacement');
    expect(await third).toBe('replacement');

    const afterReplacement = vi.fn(async () => 'new request');
    expect(await requestDeduplicator.deduplicate('same-key', afterReplacement)).toBe('new request');
    expect(afterReplacement).toHaveBeenCalledOnce();
  });

  it('cleans up an ordinary successful request', async () => {
    expect(await requestDeduplicator.deduplicate('success', async () => 'first')).toBe('first');
    const next = vi.fn(async () => 'second');
    expect(await requestDeduplicator.deduplicate('success', next)).toBe('second');
    expect(next).toHaveBeenCalledOnce();
  });

  it('cleans up an ordinary rejected request', async () => {
    await expect(requestDeduplicator.deduplicate('failure', async () => {
      throw new Error('synthetic failure');
    })).rejects.toThrow('synthetic failure');
    const next = vi.fn(async () => 'retry');
    expect(await requestDeduplicator.deduplicate('failure', next)).toBe('retry');
    expect(next).toHaveBeenCalledOnce();
  });
});
