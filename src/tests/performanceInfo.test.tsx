import React from 'react';
import { act, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { performanceProfiler } from '@/utils/performance-profiler';
import { PerformanceInfo } from '@/components/ui/performance-info';

vi.mock('@/hooks/use-performance-metrics', () => ({ usePerformanceMetrics: () => ({ metrics: { fps: 60, renderTime: 1, memoryUsage: 0, isLowPerformance: false } }) }));
const originalMemory = Object.getOwnPropertyDescriptor(performance, 'memory');
afterEach(() => {
  if (originalMemory) Object.defineProperty(performance, 'memory', originalMemory);
  else Reflect.deleteProperty(performance, 'memory');
  vi.useRealTimers();
});
describe('profiler consumer contract', () => {
  it.each([undefined, null, {}, { usedJSHeapSize: 'bad', jsHeapSizeLimit: 10 }, { usedJSHeapSize: 1, jsHeapSizeLimit: 0 }])('does not fabricate memory percentages for %j', memory => {
    Object.defineProperty(performance, 'memory', { configurable: true, value: memory });
    expect(performanceProfiler.getMemoryUsage().memoryUsagePercent).toBeUndefined();
  });
  it('calculates a valid optional memory percentage', () => {
    Object.defineProperty(performance, 'memory', { configurable: true, value: { usedJSHeapSize: 5, jsHeapSizeLimit: 10 } });
    expect(performanceProfiler.getMemoryUsage().memoryUsagePercent).toBe(50);
  });
  it('renders the actual advanced summary after its first update', () => {
    Object.defineProperty(performance, 'memory', { configurable: true, value: undefined });
    vi.useFakeTimers();
    render(<PerformanceInfo showAdvanced />);
    act(() => vi.advanceTimersByTime(2000));
    expect(screen.getByText(/Recorded metrics:/)).toBeInTheDocument();
    expect(screen.getByText('Session uptime:')).toBeInTheDocument();
    expect(screen.getByText('Unavailable')).toBeInTheDocument();
  });
});
