import { Suspense } from 'react';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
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
it('loads the app again a few times when a file is missing, and then shows the error', async () => {
  vi.useFakeTimers();
  const gone = () => Promise.reject(new Error('gone'));
  for (let time = 1; time <= 6; time++) {
    const view = open(gone);
    await act(() => vi.advanceTimersByTimeAsync(15_000));
    expect(reload).toHaveBeenCalledTimes(time);
    expect(screen.getByText('Loading…')).toBeInTheDocument();
    view.unmount();
  }
  open(gone);
  await act(() => vi.advanceTimersByTimeAsync(15_000));
  expect(screen.queryByText('Loading…')).toBeNull();
  expect(reload).toHaveBeenCalledTimes(6);
  vi.useRealTimers();
});
it('fetches the files anew before that, because the browser may have kept a wrong answer', async () => {
  const file = `${real.origin}/assets/History-abc.js`, needed = `${real.origin}/assets/ui-abc.js`, order: string[] = [];
  const link = document.head.appendChild(Object.assign(document.createElement('link'), { rel: 'modulepreload', href: needed }));
  Object.assign(window.location, { origin: real.origin });
  reload.mockImplementation(() => order.push('reload'));
  vi.stubGlobal('fetch', vi.fn(async (url: string, options: RequestInit) => { order.push(`${url} ${options.cache}`); return new Response(''); }));
  open(() => Promise.reject(new TypeError(`Failed to fetch dynamically imported module: ${file}`)));
  await waitFor(() => expect(order).toEqual([`${file} reload`, `${needed} reload`, 'reload']));
  link.remove(); vi.unstubAllGlobals();
});
it('does not reload without internet, which would lose the open app', async () => {
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
  open(() => Promise.reject(new Error('offline')));
  await waitFor(() => expect(screen.queryByText('Loading…')).toBeNull());
  expect(reload).not.toHaveBeenCalled();
});
