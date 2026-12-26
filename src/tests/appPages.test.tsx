import { Suspense } from 'react';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { page } from '@/app-pages';
import GlobalErrorBoundary from '@/components/error/GlobalErrorBoundary';

const reload = vi.fn();
const real = window.location;
beforeEach(() => {
  sessionStorage.clear(); reload.mockReset();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  Object.defineProperty(window, 'location', { configurable: true, value: { ...real, href: real.href, pathname: '/', reload } });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); Object.defineProperty(window, 'location', { configurable: true, value: real }); });
const open = (load: () => Promise<{ default: () => JSX.Element }>) => {
  const Page = page(load);
  return render(<GlobalErrorBoundary><Suspense fallback={<p>Loading…</p>}><Page /></Suspense></GlobalErrorBoundary>);
};

it('shows a page once its file is there', async () => {
  open(async () => ({ default: () => <p>Here</p> }));
  expect(await screen.findByText('Here')).toBeInTheDocument();
});
it('loads the new app once when an update removed the file, and does not repeat it', async () => {
  const gone = () => Promise.reject(new Error('gone'));
  const first = open(gone);
  await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
  expect(screen.getByText('Loading…')).toBeInTheDocument();
  first.unmount(); open(gone);
  await waitFor(() => expect(screen.queryByText('Loading…')).toBeNull());
  expect(reload).toHaveBeenCalledTimes(1);
});
it('does not reload without internet, which would lose the open app', async () => {
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
  open(() => Promise.reject(new Error('offline')));
  await waitFor(() => expect(screen.queryByText('Loading…')).toBeNull());
  expect(reload).not.toHaveBeenCalled();
});
