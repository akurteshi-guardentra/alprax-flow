import { afterEach, describe, expect, it, vi } from 'vitest';
import { offlineStorage } from '@/utils/offline-storage';
import { SecureStorage, safeSetItem } from '@/utils/storage-utils';

afterEach(() => { localStorage.clear(); vi.restoreAllMocks(); });

describe('stored data boundaries', () => {
  it.each([null, false, 0, ''])('preserves valid payload %j', async data => {
    localStorage.setItem('alprax_cache_test', JSON.stringify({ data, timestamp: 1 }));
    expect(await offlineStorage.getCache('test')).toBe(data);
    SecureStorage.setItem('test', data);
    expect(SecureStorage.getItem('test')).toBe(data);
  });
  it.each([null, [], {}, { data: 1, timestamp: 'bad' }, { data: 1, timestamp: 1, expiry: 'bad' }])('rejects malformed envelope %j', async value => {
    const raw = JSON.stringify(value);
    localStorage.setItem('alprax_cache_bad', raw);
    localStorage.setItem('alprax_bad', raw);
    expect(await offlineStorage.getCache('bad')).toBeNull();
    expect(SecureStorage.getItem('bad')).toBeNull();
  });
  it('expires at the boundary including zero and cleans malformed envelopes', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(100);
    for (const expiry of [0, 100]) {
      localStorage.setItem('alprax_cache_test', JSON.stringify({ data: 'stale', timestamp: 0, expiry }));
      expect(await offlineStorage.getCache('test')).toBeNull();
      expect(localStorage.getItem('alprax_cache_test')).toBeNull();
    }
    localStorage.setItem('alprax_cache_bad', '{}');
    localStorage.setItem('alprax_cache_empty', '');
    await offlineStorage.clearExpiredCache();
    expect(localStorage.getItem('alprax_cache_bad')).toBeNull();
    expect(localStorage.getItem('alprax_cache_empty')).toBeNull();
  });
  it.each([undefined, () => 1, Symbol('unsupported')])('preserves old values when serialization omits data', async data => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    localStorage.setItem('raw', '1');
    expect(safeSetItem('raw', data)).toBe(false);
    expect(localStorage.getItem('raw')).toBe('1');
    SecureStorage.setItem('saved', 1);
    SecureStorage.setItem('saved', data);
    expect(SecureStorage.getItem('saved')).toBe(1);
    await offlineStorage.setCache('saved', 1);
    await offlineStorage.setCache('saved', data);
    expect(await offlineStorage.getCache('saved')).toBe(1);
  });
  it.each(['null', '{}', '[{"id":"bad"}]', 'broken'])('does not overwrite corrupt queue %s', async raw => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    localStorage.setItem('alprax_offline_queue', raw);
    expect(await offlineStorage.getQueue()).toEqual([]);
    await expect(offlineStorage.addToQueue('test', {})).rejects.toThrow();
    await offlineStorage.removeFromQueue('bad');
    expect(await offlineStorage.incrementRetries('bad')).toBe(false);
    expect(localStorage.getItem('alprax_offline_queue')).toBe(raw);
  });
  it('preserves queue data through retry exhaustion', async () => {
    const id = await offlineStorage.addToQueue('test', { value: 1 });
    expect(await offlineStorage.incrementRetries(id)).toBe(true);
    expect((await offlineStorage.getQueue())[0].data).toEqual({ value: 1 });
    expect(await offlineStorage.incrementRetries(id)).toBe(true);
    expect(await offlineStorage.incrementRetries(id)).toBe(false);
    expect(await offlineStorage.getQueue()).toEqual([]);
  });
  it.each(['duplicate', 'bad-retries'])('preserves malformed queue records: %s', async mode => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const item = { id: 'one', action: 'test', data: null, timestamp: 1, retries: 0 };
    const raw = JSON.stringify(mode === 'duplicate' ? [item, item] : [item, { ...item, id: 'two', retries: '0' }]);
    localStorage.setItem('alprax_offline_queue', raw);
    expect(await offlineStorage.getQueue()).toEqual([]);
    await expect(offlineStorage.addToQueue('new', null)).rejects.toThrow();
    expect(localStorage.getItem('alprax_offline_queue')).toBe(raw);
  });
});
