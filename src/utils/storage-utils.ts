import { isStoredEnvelope } from './storage-shapes';

/**
 * Enhanced storage utilities for production
 */

export class SecureStorage {
  private static readonly PREFIX = 'alprax_';

  static setItem(key: string, value: unknown): void {
    try {
      const prefixedKey = this.PREFIX + key;
      const serializedValue = JSON.stringify({
        data: value,
        timestamp: Date.now()
      });
      if (!isStoredEnvelope(JSON.parse(serializedValue))) return;
      localStorage.setItem(prefixedKey, serializedValue);
    } catch (error) {
      console.error('Storage error:', error);
    }
  }

  static getItem(key: string): unknown | null {
    try {
      const prefixedKey = this.PREFIX + key;
      const item = localStorage.getItem(prefixedKey);
      if (!item) return null;

      const entry: unknown = JSON.parse(item);
      if (!isStoredEnvelope(entry)) return null;
      return entry.data;
    } catch (error) {
      console.error('Storage retrieval error:', error);
      return null;
    }
  }

  static removeItem(key: string): void {
    const prefixedKey = this.PREFIX + key;
    localStorage.removeItem(prefixedKey);
  }

  static clear(): void {
    const keys = Object.keys(localStorage);
    keys.forEach(key => {
      if (key.startsWith(this.PREFIX)) {
        localStorage.removeItem(key);
      }
    });
  }

  static getStorageInfo(): { used: number; available: number } {
    let used = 0;
    try {
      for (let index = 0; index < localStorage.length; index++) {
        const key = localStorage.key(index);
        if (key === null) continue;
        const value = localStorage.getItem(key);
        if (value !== null) used += value.length + key.length;
      }
    } catch (error) {
      console.error('Storage calculation error:', error);
    }

    return {
      used,
      available: 5 * 1024 * 1024 - used // Assume 5MB limit
    };
  }
}

/**
 * Safe storage utilities (existing)
 */
export const safeSetItem = (key: string, value: unknown): boolean => {
  try {
    const serialized = JSON.stringify(value);
    if (serialized === undefined) return false;
    localStorage.setItem(key, serialized);
    return true;
  } catch (error) {
    console.error(`Failed to set localStorage item ${key}:`, error);
    return false;
  }
};

export const safeGetItem = <T>(key: string, defaultValue: T, validate: (value: unknown) => value is T): T => {
  try {
    const item = localStorage.getItem(key);
    if (item === null) return defaultValue;
    const value: unknown = JSON.parse(item);
    return validate(value) ? value : defaultValue;
  } catch (error) {
    console.error(`Failed to get localStorage item ${key}:`, error);
    return defaultValue;
  }
};
