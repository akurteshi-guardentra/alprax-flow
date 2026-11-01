import { StrictMode, type ReactNode } from 'react';
import { act, cleanup, renderHook, render, screen, fireEvent } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
const logs = vi.hoisted(() => ({ userAction: vi.fn(), info: vi.fn(), error: vi.fn(), warn: vi.fn() }));
vi.mock('@/utils/logger', () => ({ logger: logs }));
import { UpdatePrompt } from '@/components/ui/UpdatePrompt';
import { usePWA } from '@/hooks/use-pwa';

class Worker extends EventTarget { state = 'installing'; scriptURL = window.location.origin + import.meta.env.BASE_URL + 'sw.js'; postMessage = vi.fn(); }
class Registration extends EventTarget { scope = window.location.origin + import.meta.env.BASE_URL; active = new Worker(); waiting: Worker | null = null; installing: Worker | null = null; unregister = vi.fn(); }
class Container extends EventTarget { getRegistration = vi.fn(); controller = {}; register = vi.fn(); }
const originalContainer = Object.getOwnPropertyDescriptor(navigator, 'serviceWorker');
let container: Container;
let registration: Registration;
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { promise, resolve }; }
async function flush() { await act(async () => { await Promise.resolve(); }); }
const strict = ({ children }: { children: ReactNode }) => <StrictMode>{children}</StrictMode>;
beforeEach(() => {
  vi.clearAllMocks();
  container = new Container(); registration = new Registration(); container.controller = registration.active;
  container.register.mockResolvedValue(registration); container.getRegistration.mockResolvedValue(registration);
  Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: container });
  vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: false, addListener: vi.fn(), removeListener: vi.fn() })));
});
afterEach(() => {
  cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks();
  if (originalContainer) Object.defineProperty(navigator, 'serviceWorker', originalContainer);
  else Reflect.deleteProperty(navigator, 'serviceWorker');
});

it('does not attach or log a registration completed after unmount', async () => {
  const pending = deferred<Registration>(); container.register.mockReturnValue(pending.promise);
  const registrationAdd = vi.spyOn(registration, 'addEventListener');
  const messageAdd = vi.spyOn(container, 'addEventListener');
  const { unmount } = renderHook(usePWA); unmount();
  await act(async () => pending.resolve(registration));
  expect(registrationAdd).not.toHaveBeenCalled(); expect(messageAdd).not.toHaveBeenCalled();
  expect(logs.info).not.toHaveBeenCalled(); expect(registration.unregister).not.toHaveBeenCalled();
});

it('coalesces StrictMode registration while only the active effect attaches listeners', async () => {
  const pending = deferred<Registration>(); container.register.mockReturnValue(pending.promise);
  const activeAdd = vi.spyOn(registration, 'addEventListener');
  renderHook(usePWA, { wrapper: strict }); await flush();
  expect(container.register).toHaveBeenCalledTimes(1);
  await act(async () => pending.resolve(registration));
  expect(activeAdd).toHaveBeenCalledTimes(1);
});

it('tracks an installing worker once and detaches its owned state listener', async () => {
  const worker = new Worker(); registration.installing = worker;
  const add = vi.spyOn(worker, 'addEventListener'); const remove = vi.spyOn(worker, 'removeEventListener');
  const { result, unmount } = renderHook(usePWA); await flush();
  act(() => { registration.dispatchEvent(new Event('updatefound')); registration.dispatchEvent(new Event('updatefound')); });
  expect(add).toHaveBeenCalledTimes(1); expect(result.current.isUpdateAvailable).toBe(false);
  act(() => { worker.state = 'installed'; worker.dispatchEvent(new Event('statechange')); });
  expect(result.current.isUpdateAvailable).toBe(true);
  const handler = add.mock.calls[0][1]; unmount();
  expect(remove).toHaveBeenCalledWith('statechange', handler);
  logs.info.mockClear();
  if (typeof handler === 'function') handler.call(worker, new Event('statechange'));
  expect(logs.info).not.toHaveBeenCalled(); expect(registration.unregister).not.toHaveBeenCalled();
});

it('removes container and registration callbacks on cleanup while preserving unrelated listeners', async () => {
  const other = vi.fn(); container.addEventListener('message', other);
  const registrationRemove = vi.spyOn(registration, 'removeEventListener');
  const messageAdd = vi.spyOn(container, 'addEventListener');
  const messageRemove = vi.spyOn(container, 'removeEventListener');
  const { result, unmount } = renderHook(usePWA); await flush();
  act(() => container.dispatchEvent(new MessageEvent('message', { data: { type: 'OTHER' } })));
  expect(result.current.isUpdateAvailable).toBe(false);
  const owned = messageAdd.mock.calls[0][1]; unmount();
  expect(messageRemove).toHaveBeenCalledWith('message', owned);
  expect(messageRemove).not.toHaveBeenCalledWith('message', other);
  expect(registrationRemove).toHaveBeenCalledTimes(1);
  other.mockClear(); container.dispatchEvent(updateMessage());
  expect(other).toHaveBeenCalledTimes(1);
});

it('isolates cleanup for two simultaneous consumers sharing one registration', async () => {
  const remove = vi.spyOn(container, 'removeEventListener');
  const first = renderHook(usePWA); const second = renderHook(usePWA); await flush();
  registration.waiting = new Worker();
  first.unmount(); expect(remove).toHaveBeenCalledTimes(1);
  act(() => container.dispatchEvent(updateMessage()));
  expect(second.result.current.isUpdateAvailable).toBe(true);
  second.unmount(); expect(remove).toHaveBeenCalledTimes(2);
  expect(registration.unregister).not.toHaveBeenCalled();
});

it.each([null, undefined, 'private failure'])('handles unknown registration rejection %s with a generic log', async failure => {
  container.register.mockRejectedValue(failure);
  renderHook(usePWA); await flush();
  expect(logs.error).toHaveBeenCalledExactlyOnceWith('Service Worker registration failed');
});

it('cleans up window lifecycle listeners and ignores retained callbacks', async () => {
  const add = vi.spyOn(window, 'addEventListener'); const remove = vi.spyOn(window, 'removeEventListener');
  const { result, unmount } = renderHook(usePWA); await flush();
  act(() => window.dispatchEvent(new Event('offline')));
  expect(result.current.isOnline).toBe(false);
  const offline = add.mock.calls.find(([name]) => name === 'offline')?.[1];
  unmount(); expect(remove).toHaveBeenCalledWith('offline', offline);
  logs.info.mockClear();
  if (typeof offline === 'function') offline.call(window, new Event('offline'));
  expect(logs.info).not.toHaveBeenCalled();
});

it('does not prefetch private routes or request an update after unmount', async () => {
  const fetch = vi.fn(() => { throw new Error('Network forbidden'); }); vi.stubGlobal('fetch', fetch);
  const view = renderHook(usePWA); await flush();
  await view.result.current.preloadCriticalResources();
  const update = view.result.current.updateApp; view.unmount(); await update();
  expect(fetch).not.toHaveBeenCalled(); expect(container.getRegistration).not.toHaveBeenCalled();
});

it('renders an honest requested update state without claiming activation', async () => {
  registration.waiting = new Worker();
  render(<UpdatePrompt />); await flush();
  act(() => container.dispatchEvent(updateMessage()));
  fireEvent.click(screen.getByRole('button', { name: 'Request update' })); await flush();
  expect(registration.waiting?.postMessage).toHaveBeenCalledExactlyOnceWith({ type: 'SKIP_WAITING' });
  expect(screen.getByRole('button', { name: 'Update requested' })).toBeDisabled();
  expect(screen.getByText('Update requested. Reopen the app after the update finishes.')).toBeInTheDocument();
  expect(logs.userAction).toHaveBeenCalledWith('app_update_requested', 'UpdatePrompt');
  expect(logs.userAction).not.toHaveBeenCalledWith('app_updated', 'UpdatePrompt');
});
it('allows retry when no own waiting update is available', async () => {
  container.getRegistration.mockResolvedValueOnce(undefined);
  registration.waiting = new Worker();
  render(<UpdatePrompt />); await flush();
  act(() => container.dispatchEvent(updateMessage()));
  fireEvent.click(screen.getByRole('button', { name: 'Request update' })); await flush();
  expect(screen.getByText('Unable to request the update. Please try again.')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Request update' })).toBeEnabled();
  fireEvent.click(screen.getByRole('button', { name: 'Request update' })); await flush();
  expect(screen.getByRole('button', { name: 'Update requested' })).toBeDisabled();
});

function updateMessage(source: unknown = registration.active) {
  const event = new MessageEvent('message', { data: { type: 'UPDATE_AVAILABLE' } });
  Object.defineProperty(event, 'source', { value: source });
  return event;
}
it('discovers existing waiting workers on mount and remount without another registration', async () => {
  registration.waiting = new Worker();
  const first = renderHook(usePWA); await flush();
  expect(first.result.current.isUpdateAvailable).toBe(true); first.unmount();
  const second = renderHook(usePWA); await flush();
  expect(second.result.current.isUpdateAvailable).toBe(true);
  expect(container.register).toHaveBeenCalledTimes(1);
});
it('observes an installing worker already present before listener attachment', async () => {
  const worker = new Worker(); registration.installing = worker;
  const view = renderHook(usePWA); await flush();
  expect(view.result.current.isUpdateAvailable).toBe(false);
  act(() => { worker.state = 'installed'; registration.waiting = worker; registration.installing = null; worker.dispatchEvent(new Event('statechange')); });
  expect(view.result.current.isUpdateAvailable).toBe(true);
});
it('ignores wrong-script workers, foreign messages and replaced-worker callbacks', async () => {
  const wrong = new Worker(); wrong.scriptURL = window.location.origin + '/other/sw.js';
  registration.waiting = wrong; registration.installing = wrong;
  const view = renderHook(usePWA); await flush();
  expect(view.result.current.isUpdateAvailable).toBe(false);
  const own = new Worker(); registration.installing = own; registration.waiting = null;
  const add = vi.spyOn(own, 'addEventListener');
  act(() => registration.dispatchEvent(new Event('updatefound')));
  const listener = add.mock.calls[0][1];
  registration.installing = null; own.state = 'installed';
  act(() => { if (typeof listener === 'function') listener.call(own, new Event('statechange')); });
  expect(view.result.current.isUpdateAvailable).toBe(false);
  registration.waiting = new Worker();
  act(() => { container.dispatchEvent(updateMessage(wrong)); container.dispatchEvent(updateMessage(own)); container.dispatchEvent(updateMessage(null)); });
  expect(view.result.current.isUpdateAvailable).toBe(false);
  act(() => container.dispatchEvent(updateMessage()));
  expect(view.result.current.isUpdateAvailable).toBe(true);
});
