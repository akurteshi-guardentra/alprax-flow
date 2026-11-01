import { StrictMode, useLayoutEffect } from 'react';
import { act, cleanup, render, renderHook, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('@/utils/performance-profiler', () => ({ performanceProfiler: { exportData: vi.fn(), clear: vi.fn() } }));
vi.mock('@/hooks/use-network-conditions', () => ({ useNetworkConditions: () => ({ connectionQuality: 'good', isDataSaverEnabled: false }) }));
vi.mock('@/hooks/use-data-saver', () => ({ useDataSaverMode: () => ({ isLowEndDevice: false }) }));
import { usePerformanceMetrics } from '@/hooks/use-performance-metrics';
import { useMobilePerformanceSummary } from '@/hooks/use-mobile-performance-summary';
import { PerformanceInfo } from '@/components/ui/performance-info';

let now = 0;
let nextFrame = 0;
let frames: Map<number, FrameRequestCallback>;
let cancelled: number[];
const originalMemory = Object.getOwnPropertyDescriptor(performance, 'memory');
function memory(value: unknown) { Object.defineProperty(performance, 'memory', { configurable: true, value }); }
function tick(time: number) {
  now = time;
  const callbacks = [...frames.values()]; frames.clear();
  act(() => callbacks.forEach(callback => callback(time)));
}
beforeEach(() => {
  vi.useFakeTimers(); now = 0; nextFrame = 0; frames = new Map(); cancelled = [];
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  vi.stubGlobal('requestAnimationFrame', vi.fn((callback: FrameRequestCallback) => { frames.set(++nextFrame, callback); return nextFrame; }));
  vi.stubGlobal('cancelAnimationFrame', vi.fn((id: number) => { cancelled.push(id); frames.delete(id); }));
  vi.stubGlobal('fetch', vi.fn(() => { throw new Error('No network permitted'); }));
  memory(undefined);
});
afterEach(() => {
  cleanup(); expect(fetch).not.toHaveBeenCalled();
  vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers();
  if (originalMemory) Object.defineProperty(performance, 'memory', originalMemory);
  else Reflect.deleteProperty(performance, 'memory');
});

describe('observed performance measurements', () => {
  it('leaves unmeasured values unavailable and renders no good-performance claim', () => {
    const { result } = renderHook(usePerformanceMetrics);
    expect(result.current.metrics).toEqual({ renderTime: null, fps: null, memoryUsage: null, isLowPerformance: false });
    render(<PerformanceInfo showAdvanced />);
    expect(screen.getAllByText('Unavailable')).toHaveLength(3);
    expect(screen.getByText('Performance unavailable')).toBeInTheDocument();
    expect(screen.queryByText('Good Performance')).not.toBeInTheDocument();
  });
  it.each([undefined, {}, { usedJSHeapSize: -1, jsHeapSizeLimit: 10 }, { usedJSHeapSize: 1, jsHeapSizeLimit: 0 }, { usedJSHeapSize: Infinity, jsHeapSizeLimit: 10 }, { usedJSHeapSize: 1, jsHeapSizeLimit: NaN }, { usedJSHeapSize: '1', jsHeapSizeLimit: 10 }, { usedJSHeapSize: 11, jsHeapSizeLimit: 10 }])('rejects unavailable or malformed heap data %j', value => {
    memory(value); const { result } = renderHook(usePerformanceMetrics);
    expect(result.current.metrics.memoryUsage).toBeNull();
  });
  it('accepts observed zero memory and updates only from valid readings', () => {
    memory({ usedJSHeapSize: 0, jsHeapSizeLimit: 10 });
    const { result } = renderHook(usePerformanceMetrics);
    expect(result.current.metrics.memoryUsage).toBe(0);
    memory({ usedJSHeapSize: 5, jsHeapSizeLimit: 10 });
    act(() => vi.advanceTimersByTime(2000)); expect(result.current.metrics.memoryUsage).toBe(.5);
    memory(undefined); act(() => vi.advanceTimersByTime(2000)); expect(result.current.metrics.memoryUsage).toBeNull();
  });
  it('contains throwing optional heap capability', () => {
    Object.defineProperty(performance, 'memory', { configurable: true, get: () => { throw new Error('Unsupported'); } });
    const { result } = renderHook(usePerformanceMetrics); expect(result.current.metrics.memoryUsage).toBeNull();
  });
  it('counts the boundary frame and preserves a slow render across healthy FPS updates', () => {
    const { result } = renderHook(usePerformanceMetrics);
    const end = result.current.measureRenderTime('test'); now = 30; act(end);
    for (let i = 1; i <= 60; i++) tick(i * 1000 / 60);
    expect(result.current.metrics.fps).toBe(60); expect(result.current.metrics.isLowPerformance).toBe(true);
    const fast = result.current.measureRenderTime('test'); act(fast);
    expect(result.current.metrics.renderTime).toBe(0); expect(result.current.metrics.isLowPerformance).toBe(false);
  });
  it('does not clear low FPS on a fast render', () => {
    const { result } = renderHook(usePerformanceMetrics); tick(1000);
    const end = result.current.measureRenderTime('test'); act(end);
    expect(result.current.metrics.fps).toBe(1); expect(result.current.metrics.isLowPerformance).toBe(true);
  });
  it('ignores repeated completion and invalid elapsed samples', () => {
    const { result } = renderHook(usePerformanceMetrics);
    const finish = result.current.measureRenderTime('test'); now = 5; act(finish); now = 500; act(finish);
    expect(result.current.metrics.renderTime).toBe(5);
    const invalid = result.current.measureRenderTime('test'); now = NaN; act(invalid);
    expect(result.current.metrics.renderTime).toBe(5);
  });
  it('cancels StrictMode resources and makes retained callbacks inert after unmount', () => {
    const { result, unmount } = renderHook(usePerformanceMetrics, { wrapper: StrictMode });
    expect(cancelled).toHaveLength(1); expect(frames.size).toBe(1); expect(vi.getTimerCount()).toBe(1);
    const callbacks = [...frames.values()]; const end = result.current.measureRenderTime('test');
    unmount(); expect(frames.size).toBe(0); expect(vi.getTimerCount()).toBe(0);
    act(() => { now = 5000; callbacks.forEach(callback => callback(now)); end(); });
    expect(frames.size).toBe(0); expect(vi.getTimerCount()).toBe(0);
  });
  it('rejects a completion and frame retained from the first StrictMode lifetime', () => {
    const endings: Array<() => void> = [];
    const { result } = renderHook(() => {
      const value = usePerformanceMetrics();
      const { measureRenderTime } = value;
      useLayoutEffect(() => { endings.push(measureRenderTime('test')); }, [measureRenderTime]);
      return value;
    }, { wrapper: StrictMode });
    const staleFrame = vi.mocked(requestAnimationFrame).mock.calls[0][0];
    expect(endings).toHaveLength(2);
    act(() => { now = 50; endings[0](); staleFrame(now); });
    expect(result.current.metrics.renderTime).toBeNull(); expect(result.current.metrics.fps).toBeNull(); expect(frames.size).toBe(1);
    act(endings[1]); expect(result.current.metrics.renderTime).toBe(50);
  });
  it('keeps concurrent monitoring ownership separate', () => {
    const a = renderHook(usePerformanceMetrics); const b = renderHook(usePerformanceMetrics);
    expect(frames.size).toBe(2); a.unmount(); expect(frames.size).toBe(1); tick(1000);
    expect(b.result.current.metrics.fps).toBe(1);
  });
  it('summary shares the observed FPS loop without inventing average or interaction readings', () => {
    const { result } = renderHook(() => useMobilePerformanceSummary('test'));
    expect(frames.size).toBe(1); expect(result.current.frameRate).toBeNull(); expect(result.current.performanceScore).toBeNull();
    expect(result.current.averageRenderTime).toBeNull(); expect(result.current.interactionDelay).toBeNull();
    tick(1000); expect(result.current.frameRate).toBe(1);
  });
});



