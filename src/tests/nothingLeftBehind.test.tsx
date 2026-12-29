import { render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import GlobalErrorBoundary from '@/components/error/GlobalErrorBoundary';
import { Line } from '@/components/app/ui';
import { ErrorTracker } from '@/utils/error-tracking';
import { performanceMonitor } from '@/utils/performance';

beforeEach(() => { localStorage.clear(); vi.spyOn(console, 'error').mockImplementation(() => undefined); });
afterEach(() => { vi.restoreAllMocks(); window.history.replaceState(null, '', '/'); });

it('keeps errors and measurements off the phone, and secrets out of the address', () => {
  window.history.replaceState(null, '', '/reset-password?code=secret#access_token=secret');
  const tracker = ErrorTracker.getInstance();
  tracker.captureError(new Error('Broken'));
  performanceMonitor.recordMetric('https://example.test/rest?id=eq.1', 5);
  expect(tracker.getErrorReports().at(-1)?.context.url).toBe(`${window.location.origin}/reset-password`);
  expect(localStorage).toHaveLength(0);
});

it('keeps nothing on the phone after a page broke', () => {
  const Broken = () => { throw new Error('Broken'); };
  render(<GlobalErrorBoundary><Broken /></GlobalErrorBoundary>);
  expect(screen.getByRole('alert')).toHaveTextContent('Something went wrong');
  expect(localStorage).toHaveLength(0);
});

it('lets a long email go onto a new line only after its @', () => {
  const { container } = render(<Line lead={null} title="somebody.long@example.test" />);
  expect(container.querySelector('wbr')?.previousSibling?.textContent).toBe('somebody.long@');
  expect(container).toHaveTextContent('somebody.long@example.test');
});
