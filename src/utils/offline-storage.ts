import { isRecord, isStoredEnvelope, isTimestamp } from './storage-shapes';

interface CacheEntry {
  data: unknown
  timestamp: number
  expiry?: number
}

interface QueueItem {
  id: string
  action: string
  data: unknown
  timestamp: number
  retries: number
}

function isQueue(value: unknown): value is QueueItem[] {
  if (!Array.isArray(value)) return false;
  const ids = new Set<string>();
  return value.every(item => {
    if (!isRecord(item) || typeof item.id !== 'string' || !item.id.trim() ||
        typeof item.action !== 'string' || !item.action.trim() ||
        !Object.prototype.hasOwnProperty.call(item, 'data') || !isTimestamp(item.timestamp) ||
        typeof item.retries !== 'number' || !Number.isSafeInteger(item.retries) || item.retries < 0 || ids.has(item.id)) return false;
    ids.add(item.id);
    return true;
  });
}

class OfflineStorage {
  private readonly CACHE_PREFIX = 'alprax_cache_'
  private readonly QUEUE_KEY = 'alprax_offline_queue'
  private readonly MAX_RETRIES = 3
  private readonly DEFAULT_TTL = 24 * 60 * 60 * 1000 // 24 hours

  // Cache management
  async setCache(key: string, data: unknown, ttl: number = this.DEFAULT_TTL): Promise<void> {
    try {
      const entry: CacheEntry = {
        data,
        timestamp: Date.now(),
        expiry: Date.now() + ttl
      }
      
      const serialized = JSON.stringify(entry)
      if (!isStoredEnvelope(JSON.parse(serialized))) throw new Error('Invalid cache envelope')
      localStorage.setItem(this.CACHE_PREFIX + key, serialized)
    } catch (error) {
      console.warn('Failed to set cache:', error)
    }
  }

  async getCache(key: string): Promise<unknown | null> {
    try {
      const item = localStorage.getItem(this.CACHE_PREFIX + key)
      if (!item) return null

      const entry: unknown = JSON.parse(item)
      if (!isStoredEnvelope(entry)) return null
      
      // Check if expired
      if (entry.expiry !== undefined && Date.now() >= entry.expiry) {
        this.removeCache(key)
        return null
      }

      return entry.data
    } catch (error) {
      console.warn('Failed to get cache:', error)
      return null
    }
  }

  async removeCache(key: string): Promise<void> {
    try {
      localStorage.removeItem(this.CACHE_PREFIX + key)
    } catch (error) {
      console.warn('Failed to remove cache:', error)
    }
  }

  async clearExpiredCache(): Promise<void> {
    try {
      const keys = Object.keys(localStorage)
      const now = Date.now()

      for (const key of keys) {
        if (key.startsWith(this.CACHE_PREFIX)) {
          const item = localStorage.getItem(key)
          if (item !== null) {
            try {
              const entry: unknown = JSON.parse(item)
              if (!isStoredEnvelope(entry) || (entry.expiry !== undefined && now >= entry.expiry)) {
                localStorage.removeItem(key)
              }
            } catch {
              // Invalid entry, remove it
              localStorage.removeItem(key)
            }
          }
        }
      }
    } catch (error) {
      console.warn('Failed to clear expired cache:', error)
    }
  }

  // Offline queue management
  async addToQueue(action: string, data: unknown): Promise<string> {
    try {
      const queue = this.readQueue()
      const item: QueueItem = {
        id: `${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
        action,
        data,
        timestamp: Date.now(),
        retries: 0
      }

      queue.push(item)
      if (!isQueue(queue)) throw new Error('Invalid offline queue entry')
      const serialized = JSON.stringify(queue)
      if (!isQueue(JSON.parse(serialized))) throw new Error('Offline queue data is not JSON serializable')
      localStorage.setItem(this.QUEUE_KEY, serialized)
      
      return item.id
    } catch (error) {
      console.error('Failed to add to queue:', error)
      throw error
    }
  }

  async getQueue(): Promise<QueueItem[]> {
    try {
      return this.readQueue()
    } catch (error) {
      console.warn('Failed to get queue:', error)
      return []
    }
  }

  private readQueue(): QueueItem[] {
    const raw = localStorage.getItem(this.QUEUE_KEY)
    if (raw === null) return []
    const value: unknown = JSON.parse(raw)
    if (!isQueue(value)) throw new Error('Invalid stored offline queue')
    return value
  }

  async removeFromQueue(id: string): Promise<void> {
    try {
      const queue = this.readQueue()
      const filtered = queue.filter(item => item.id !== id)
      localStorage.setItem(this.QUEUE_KEY, JSON.stringify(filtered))
    } catch (error) {
      console.warn('Failed to remove from queue:', error)
    }
  }

  async incrementRetries(id: string): Promise<boolean> {
    try {
      const queue = this.readQueue()
      const item = queue.find(item => item.id === id)
      
      if (!item) return false

      item.retries++
      
      if (item.retries >= this.MAX_RETRIES) {
        await this.removeFromQueue(id)
        return false
      }

      localStorage.setItem(this.QUEUE_KEY, JSON.stringify(queue))
      return true
    } catch (error) {
      console.warn('Failed to increment retries:', error)
      return false
    }
  }

  async clearQueue(): Promise<void> {
    try {
      localStorage.removeItem(this.QUEUE_KEY)
    } catch (error) {
      console.warn('Failed to clear queue:', error)
    }
  }

  // Storage utilities
  async getStorageInfo(): Promise<{
    used: number
    available: number
    quota: number
  }> {
    try {
      if ('storage' in navigator && 'estimate' in navigator.storage) {
        const estimate = await navigator.storage.estimate()
        return {
          used: estimate.usage || 0,
          available: (estimate.quota || 0) - (estimate.usage || 0),
          quota: estimate.quota || 0
        }
      }
    } catch (error) {
      console.warn('Storage API not available:', error)
    }

    // Fallback estimation
    let used = 0
    try {
      for (let index = 0; index < localStorage.length; index++) {
        const key = localStorage.key(index)
        if (key === null) continue
        const value = localStorage.getItem(key)
        if (value !== null) used += value.length
      }
    } catch (error) {
      console.warn('Failed to estimate storage:', error)
    }

    return {
      used,
      available: 5 * 1024 * 1024 - used, // Assume 5MB limit
      quota: 5 * 1024 * 1024
    }
  }

  async cleanup(): Promise<void> {
    await this.clearExpiredCache()
    
    const storageInfo = await this.getStorageInfo()
    const usagePercent = storageInfo.used / storageInfo.quota
    
    // If using more than 80% of storage, clean up old cache entries
    if (usagePercent > 0.8) {
      try {
        const keys = Object.keys(localStorage)
        const cacheKeys = keys
          .filter(key => key.startsWith(this.CACHE_PREFIX))
          .map(key => {
            try {
              const entry: unknown = JSON.parse(localStorage.getItem(key) || '{}')
              return { key, timestamp: isStoredEnvelope(entry) ? entry.timestamp : 0 }
            } catch {
              return { key, timestamp: 0 }
            }
          })
          .sort((a, b) => a.timestamp - b.timestamp)

        // Remove oldest 25% of cache entries
        const toRemove = Math.ceil(cacheKeys.length * 0.25)
        for (let i = 0; i < toRemove; i++) {
          localStorage.removeItem(cacheKeys[i].key)
        }
      } catch (error) {
        console.warn('Failed to cleanup storage:', error)
      }
    }
  }
}

export const offlineStorage = new OfflineStorage()
