import { useState, useLayoutEffect, useCallback, useRef } from 'react';

interface PerformanceMetrics {
  renderTime: number | null;
  memoryUsage: number | null;
  fps: number | null;
  isLowPerformance: boolean;
}

const emptyMetrics: PerformanceMetrics = { renderTime: null, memoryUsage: null, fps: null, isLowPerformance: false };
const observedLow = (metrics: PerformanceMetrics) =>
  (metrics.renderTime !== null && metrics.renderTime > 16.67) || (metrics.fps !== null && metrics.fps < 45);

function heapUsage(): number | null {
  try {
    const memory = (performance as Performance & { memory?: { usedJSHeapSize?: unknown; jsHeapSizeLimit?: unknown } }).memory;
    const used = memory?.usedJSHeapSize;
    const limit = memory?.jsHeapSizeLimit;
    if (typeof used !== 'number' || !Number.isFinite(used) || used < 0 ||
        typeof limit !== 'number' || !Number.isFinite(limit) || limit <= 0 || used > limit) return null;
    const ratio = used / limit;
    return Number.isFinite(ratio) ? ratio : null;
  } catch { return null; }
}

export function usePerformanceMetrics() {
  const [metrics, setMetrics] = useState<PerformanceMetrics>(emptyMetrics);
  const scope = useRef<object | null>(null);

  // A completion belongs to the committed monitoring lifetime that created it.
  const measureRenderTime = useCallback((_componentName: string) => {
    const owner = scope.current;
    const start = performance.now();
    let completed = false;
    return () => {
      if (!owner || scope.current !== owner || completed) return;
      completed = true;
      const elapsed = performance.now() - start;
      if (!Number.isFinite(elapsed) || elapsed < 0) return;
      setMetrics(previous => {
        if (scope.current !== owner) return previous;
        const next = { ...previous, renderTime: elapsed };
        return { ...next, isLowPerformance: observedLow(next) };
      });
    };
  }, []);

  useLayoutEffect(() => {
    const owner = {};
    scope.current = owner;
    let active = true;
    let frame: number;
    let count = 0;
    let started = performance.now();
    const current = () => active && scope.current === owner;
    const updateMemory = () => {
      if (!current()) return;
      const memoryUsage = heapUsage();
      if (!current()) return;
      setMetrics(previous => current() ? { ...previous, memoryUsage } : previous);
    };
    setMetrics({ ...emptyMetrics, memoryUsage: heapUsage() });
    const timer = setInterval(updateMemory, 2000);
    const animate = () => {
      if (!current()) return;
      const now = performance.now();
      if (Number.isFinite(now) && Number.isFinite(started) && now >= started) {
        count++;
        const elapsed = now - started;
        if (elapsed >= 1000) {
          const fps = Math.round(count * 1000 / elapsed);
          setMetrics(previous => {
            if (!current()) return previous;
            const next = { ...previous, fps };
            return { ...next, isLowPerformance: observedLow(next) };
          });
          count = 0;
          started = now;
        }
      } else {
        started = now;
        count = 0;
      }
      if (current()) frame = requestAnimationFrame(animate);
    };
    frame = requestAnimationFrame(animate);
    return () => {
      active = false;
      if (scope.current === owner) scope.current = null;
      clearInterval(timer);
      cancelAnimationFrame(frame);
    };
  }, []);

  return { metrics, measureRenderTime };
}
