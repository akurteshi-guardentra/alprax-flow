import { StrictMode } from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ metrics: {} as Record<string, unknown>, supported: true, report: vi.fn() }));
vi.mock('@/hooks/use-performance-monitor', () => ({ usePerformanceMonitor: () => ({ metrics: mocks.metrics, isSupported: mocks.supported, performanceScore: 100, logPerformanceReport: mocks.report }) }));
vi.mock('@/integrations/supabase/client', () => { throw new Error('Real client forbidden'); });
vi.mock('@/hooks/use-mobile', () => { throw new Error('Device probing forbidden'); });
import { PerformanceAnalyzer } from '@/components/performance/PerformanceAnalyzer';
function mount() { return render(<StrictMode><PerformanceAnalyzer /></StrictMode>); }
function panel(name: string) {
  const heading = screen.getByRole('heading', { name });
  const card = heading.closest('[aria-label]');
  if (!card) throw new Error('Missing metric card');
  return within(card as HTMLElement);
}
function tab(name: string) { fireEvent.mouseDown(screen.getByRole('tab', { name }), { button: 0, ctrlKey: false }); }
beforeEach(() => {
  mocks.metrics = {}; mocks.supported = true; mocks.report.mockClear();
  vi.useFakeTimers();
  vi.stubGlobal('fetch', vi.fn(() => { throw new Error('Network forbidden'); }));
  vi.stubGlobal('PerformanceObserver', vi.fn(() => { throw new Error('Real observer forbidden'); }));
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });
it('renders actual named vital fields with measured threshold statuses', () => {
  mocks.metrics = { firstContentfulPaint: 1900, largestContentfulPaint: 4000, firstInputDelay: 50, cumulativeLayoutShift: 0.05 };
  mount();
  expect(panel('First Contentful Paint').getByText('1900ms')).toBeInTheDocument();
  expect(panel('First Contentful Paint').getByText('Warning')).toBeInTheDocument();
  expect(panel('Largest Contentful Paint').getByText('Critical')).toBeInTheDocument();
  expect(panel('First Input Delay').getByText('50ms')).toBeInTheDocument();
  expect(panel('Cumulative Layout Shift').getByText('0.050')).toBeInTheDocument();
  expect(screen.queryByText('Performance Score')).not.toBeInTheDocument();
});
it('preserves measured zero rather than replacing it with random data', () => {
  mocks.metrics = { firstContentfulPaint: 0, largestContentfulPaint: 0, firstInputDelay: 0, cumulativeLayoutShift: 0, pageLoad: 0, domNodes: 0, memoryUsage: 0 };
  mount();
  expect(panel('First Contentful Paint').getByText('0ms')).toBeInTheDocument();
  expect(panel('Cumulative Layout Shift').getByText('0.000')).toBeInTheDocument();
  tab('Network'); expect(screen.getByText('Page Load Time: 0ms')).toBeInTheDocument();
  expect(screen.getByText('DOM Nodes: 0')).toBeInTheDocument();
  tab('Resources'); expect(screen.getByText('Memory Usage: 0.00 MB')).toBeInTheDocument();
});
it.each([undefined, null, '12', NaN, Infinity, -1])('marks missing or malformed measurement %s unavailable without a good score', value => {
  mocks.metrics = { firstContentfulPaint: value, largestContentfulPaint: value, firstInputDelay: value, cumulativeLayoutShift: value };
  mount();
  expect(panel('First Contentful Paint').getAllByText('Unavailable')).toHaveLength(2);
  expect(screen.queryByText('Good')).not.toBeInTheDocument();
});
it('does not claim unsupported TTI, bundle size, connection speed, or heap percentages', () => {
  mocks.metrics = { memoryUsage: 2, pageLoad: 1234, domNodes: 42 };
  const view = mount();
  expect(panel('Bundle Size').getByText(/Unavailable/)).toBeInTheDocument();
  expect(panel('Time to Interactive').getByText(/Unavailable/)).toBeInTheDocument();
  tab('Resources'); expect(screen.getByText('Memory Usage: 2.00 MB')).toBeInTheDocument();
  expect(screen.getByText('Heap Limit: Unavailable')).toBeInTheDocument();
  expect(view.container.querySelector('[role="progressbar"]')).toBeNull();
  tab('Network'); expect(screen.getByText('Connection Speed: Unavailable')).toBeInTheDocument();
});
it('never manufactures a load test or calls measurement/network services', () => {
  mount(); tab('Load Tests');
  fireEvent.click(screen.getByRole('button', { name: 'Load testing unavailable' }));
  act(() => vi.advanceTimersByTime(10000));
  expect(screen.getByRole('button', { name: 'Load testing unavailable' })).toBeDisabled();
  expect(screen.queryByText('Concurrent Users')).not.toBeInTheDocument();
  expect(mocks.report).not.toHaveBeenCalled(); expect(fetch).not.toHaveBeenCalled(); expect(PerformanceObserver).not.toHaveBeenCalled();
});
it('hides supplied measurements when browser monitoring is unsupported', () => {
  mocks.supported = false; mocks.metrics = { firstContentfulPaint: 100 };
  mount(); expect(screen.getByRole('status')).toHaveTextContent('Performance monitoring is unavailable');
  expect(panel('First Contentful Paint').queryByText('100ms')).not.toBeInTheDocument();
  expect(screen.queryByText('Good')).not.toBeInTheDocument();
});
