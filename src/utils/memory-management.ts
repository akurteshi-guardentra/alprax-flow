/**
 * Memory management utilities for production
 */

export interface MemoryInfo {
  usedJSHeapSize: number;
  totalJSHeapSize: number;
  jsHeapSizeLimit: number;
}

export class MemoryManager {
  private static observers = new Set<PerformanceObserver>();
  private static memoryThreshold = 50 * 1024 * 1024; // 50MB

  static initialize(): void {
    if (typeof window === 'undefined') return;

    // Monitor memory usage
    if ('memory' in performance) {
      this.monitorMemoryUsage();
    }

    // Clean up observers on page unload
    window.addEventListener('beforeunload', () => {
      this.cleanup();
    });

    // Periodic cleanup
    setInterval(() => {
      this.performCleanup();
    }, 60000); // Every minute
  }

  private static monitorMemoryUsage(): void {
    try {
      const observer = new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          if (entry.entryType === 'measure') {
            console.debug('Performance measure:', entry.name, entry.duration);
          }
        }
      });

      observer.observe({ entryTypes: ['measure'] });
      this.observers.add(observer);
    } catch (error) {
      console.warn('Performance observer not supported:', error);
    }
  }

  static getMemoryInfo(): MemoryInfo | null {
    if (typeof performance === 'undefined' || !('memory' in performance)) return null;
    const memory = performance.memory;
    if (!memory || typeof memory !== 'object'
      || !('usedJSHeapSize' in memory) || typeof memory.usedJSHeapSize !== 'number'
      || !Number.isFinite(memory.usedJSHeapSize) || memory.usedJSHeapSize < 0
      || !('totalJSHeapSize' in memory) || typeof memory.totalJSHeapSize !== 'number'
      || !Number.isFinite(memory.totalJSHeapSize) || memory.totalJSHeapSize < 0
      || !('jsHeapSizeLimit' in memory) || typeof memory.jsHeapSizeLimit !== 'number'
      || !Number.isFinite(memory.jsHeapSizeLimit) || memory.jsHeapSizeLimit < 0) return null;
    return { usedJSHeapSize: memory.usedJSHeapSize, totalJSHeapSize: memory.totalJSHeapSize,
      jsHeapSizeLimit: memory.jsHeapSizeLimit };
  }

  static isMemoryPressure(): boolean {
    const memoryInfo = this.getMemoryInfo();
    if (!memoryInfo) return false;

    return memoryInfo.usedJSHeapSize > this.memoryThreshold;
  }

  private static performCleanup(): void {
    // Clear old caches if memory pressure
    if (this.isMemoryPressure()) {
      console.log('Memory pressure detected, performing cleanup');
      
      // Clear transaction cache
      if ('transactionCache' in window) {
        const cache = window.transactionCache;
        if (cache && typeof cache === 'object' && 'clearAllCaches' in cache
          && typeof cache.clearAllCaches === 'function') cache.clearAllCaches();
      }

      // Force garbage collection if available
      if ('gc' in window && typeof window.gc === 'function') window.gc();
    }
  }

  static cleanup(): void {
    this.observers.forEach(observer => {
      try {
        observer.disconnect();
      } catch (error) {
        console.error('Error disconnecting observer:', error);
      }
    });
    this.observers.clear();
  }
}