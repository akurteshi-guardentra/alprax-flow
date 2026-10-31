import { afterEach, describe, expect, it } from 'vitest';
import { SecureStorage } from '@/utils/storage-utils';
import { offlineStorage } from '@/utils/offline-storage';

afterEach(() => localStorage.clear());

describe('storage estimates with reserved key names', () => {
  it('counts secure-storage usage when a key shadows hasOwnProperty', () => {
    localStorage.setItem('hasOwnProperty', 'abc');
    localStorage.setItem('other', '12345');
    const used = 'hasOwnProperty'.length + 3 + 'other'.length + 5;
    expect(SecureStorage.getStorageInfo()).toEqual({ used, available: 5 * 1024 * 1024 - used });
  });

  it('counts fallback offline-storage values when hasOwnProperty is shadowed', async () => {
    localStorage.setItem('hasOwnProperty', 'abc');
    localStorage.setItem('other', '12345');
    expect(await offlineStorage.getStorageInfo()).toEqual({
      used: 8, available: 5 * 1024 * 1024 - 8, quota: 5 * 1024 * 1024,
    });
  });
});
