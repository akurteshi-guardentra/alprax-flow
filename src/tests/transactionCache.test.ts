import { afterEach, describe, expect, it, vi } from 'vitest';
import { transactionCache } from '@/utils/transaction-cache';

afterEach(() => { vi.restoreAllMocks(); localStorage.clear(); });
describe('transaction cache integrity', () => {
  it('protects its index metadata from reserved-key operations', () => {
    const raw = '["existing"]';
    localStorage.setItem('txcache_index', raw);
    expect(transactionCache.storeTransactions('index', [])).toBe(false);
    expect(transactionCache.clearCache('index')).toBe(false);
    expect(transactionCache.getTransactions('index').data).toBeNull();
    expect(localStorage.getItem('txcache_index')).toBe(raw);
  });
  it('reports empty stats and epoch timestamps without confusing them', () => {
    expect(transactionCache.getCacheStats().oldestTimestamp).toBeNull();
    expect(transactionCache.getCacheStats().newestTimestamp).toBeNull();
    vi.spyOn(Date, 'now').mockReturnValue(0);
    expect(transactionCache.storeTransactions('epoch', [])).toBe(true);
    expect(transactionCache.getCacheStats().oldestTimestamp).toBe(0);
    expect(transactionCache.getCacheStats().newestTimestamp).toBe(0);
  });
  it('does not report a future timestamp as fresh', () => {
    vi.spyOn(Date, 'now').mockReturnValue(100);
    localStorage.setItem('txcache_test', JSON.stringify({ timestamp: 101, data: [], version: '1.0' }));
    expect(transactionCache.getTransactions('test').isFresh).toBe(false);
  });
  it.each([{}, null, { timestamp: 'bad', data: [], version: '1.0' }, { timestamp: 1, data: {}, version: '1.0' }, { timestamp: 1, data: [], version: '2.0' }])('rejects malformed envelope %j', value => {
    localStorage.setItem('txcache_test', JSON.stringify(value));
    expect(transactionCache.getTransactions('test')).toEqual({ data: null, isFresh: false, timestamp: null });
  });
  it('recovers a malformed index and returns valid data with exact freshness', () => {
    vi.spyOn(Date, 'now').mockReturnValue(100);
    localStorage.setItem('txcache_index', '{}');
    expect(transactionCache.storeTransactions('test', [{ id: 1 }])).toBe(true);
    expect(JSON.parse(localStorage.getItem('txcache_index')!)).toEqual(['test']);
    expect(transactionCache.getTransactions('test').data).toEqual([{ id: 1 }]);
    expect(transactionCache.getTransactions('test', { maxAge: 0 }).isFresh).toBe(false);
  });
  it.each(['payload', 'index'])('reports failed %s writes without claiming success', target => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    localStorage.setItem('txcache_test', 'old');
    const setItem = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (key, value) {
      if ((target === 'payload' && key === 'txcache_test') || (target === 'index' && key === 'txcache_index')) throw new Error('Quota');
      setItem.call(this, key, value);
    });
    expect(transactionCache.storeTransactions('test', [])).toBe(false);
    if (target === 'payload') expect(localStorage.getItem('txcache_test')).toBe('old');
  });
});
