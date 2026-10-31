import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { usePerformanceMonitor } from '@/hooks/use-performance-monitor';

vi.mock('@/utils/logger', () => ({ logger: { warn: vi.fn(), performance: vi.fn(), info: vi.fn() } }));

type Entry = PerformanceEntry & Record<string, unknown>;
function setup(memory?: unknown) {
  const observers: Observer[] = [];
  class Observer {
    types: string[] = [];
    disconnect = vi.fn();
    constructor(readonly callback: PerformanceObserverCallback) { observers.push(this); }
    observe(options: PerformanceObserverInit) { this.types = options.entryTypes ?? []; }
    emit(entries: Entry[]) {
      this.callback({
        getEntries: () => entries,
        getEntriesByName: (name, type) => entries.filter(entry => entry.name === name && (!type || entry.entryType === type)),
        getEntriesByType: type => entries.filter(entry => entry.entryType === type),
      }, this as unknown as PerformanceObserver);
    }
  }
  vi.stubGlobal('PerformanceObserver', Observer);
  vi.stubGlobal('performance', { now: () => 0, getEntriesByType: () => [], memory });
  const hook = renderHook(() => usePerformanceMonitor());
  return { ...hook, observers, observer: (type: string) => observers.find(item => item.types.includes(type))! };
}
const entry = (fields: Record<string, unknown> = {}): Entry => ({
  name: 'synthetic', entryType: 'test', startTime: 10, duration: 0, toJSON: () => ({}), ...fields,
});
afterEach(() => vi.unstubAllGlobals());

describe('optional performance entry boundaries', () => {
  it.each([undefined, null, {}, { usedJSHeapSize: 'invalid' }, { usedJSHeapSize: NaN }, { usedJSHeapSize: -1 }])('ignores unsupported heap data %j', memory => {
    const { result } = setup(memory);
    expect(result.current.metrics.memoryUsage).toBeUndefined();
    expect(result.current.metrics.domNodes).toBeGreaterThan(0);
  });
  it('reports valid heap usage and disconnects observers', () => {
    const { result, unmount, observers } = setup({ usedJSHeapSize: 2 * 1024 * 1024 });
    expect(result.current.metrics.memoryUsage).toBe(2);
    unmount();
    observers.forEach(observer => expect(observer.disconnect).toHaveBeenCalledOnce());
  });
  it('handles empty paint entries and ignores malformed input/shift entries', () => {
    const { result, observer } = setup();
    act(() => {
      observer('largest-contentful-paint').emit([]);
      observer('first-input').emit([entry(), entry({ processingStart: 'bad' })]);
      observer('layout-shift').emit([entry(), entry({ hadRecentInput: false, value: NaN })]);
    });
    expect(result.current.metrics.firstInputDelay).toBeUndefined();
    expect(result.current.metrics.cumulativeLayoutShift).toBeUndefined();
    act(() => {
      observer('first-input').emit([entry({ processingStart: 35 })]);
      observer('layout-shift').emit([entry({ hadRecentInput: true, value: 1 }), entry({ hadRecentInput: false, value: 0.05 })]);
      observer('largest-contentful-paint').emit([entry({ startTime: 100 })]);
    });
    expect(result.current.metrics.firstInputDelay).toBe(25);
    expect(result.current.metrics.cumulativeLayoutShift).toBe(0.05);
    expect(result.current.metrics.largestContentfulPaint).toBe(100);
  });
});
