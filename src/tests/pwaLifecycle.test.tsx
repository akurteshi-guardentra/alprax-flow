import { StrictMode, type ReactNode } from 'react';
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
const logs = vi.hoisted(() => ({ info: vi.fn(), error: vi.fn(), warn: vi.fn() }));
vi.mock('@/utils/logger', () => ({ logger: logs }));
import { usePWA } from '@/hooks/use-pwa';

class Worker extends EventTarget { state = 'installing'; }
class Registration extends EventTarget { installing: Worker | null = null; unregister = vi.fn(); }
class Container extends EventTarget { controller = {}; register = vi.fn(); }
const originalContainer = Object.getOwnPropertyDescriptor(navigator, 'serviceWorker');
let container: Container;
let registration: Registration;
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { promise, resolve }; }
async function flush() { await act(async () => { await Promise.resolve(); }); }
const strict = ({ children }: { children: ReactNode }) => <StrictMode>{children}</StrictMode>;
beforeEach(() => {
  vi.clearAllMocks();
  container = new Container(); registration = new Registration();
  container.register.mockResolvedValue(registration);
  Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: container });
  vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: false })));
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

it('ignores StrictMode stale registration while the live effect remains functional', async () => {
  const old = deferred<Registration>(); const live = deferred<Registration>();
  container.register.mockReturnValueOnce(old.promise).mockReturnValueOnce(live.promise);
  const abandoned = new Registration(); const abandonedAdd = vi.spyOn(abandoned, 'addEventListener');
  const activeAdd = vi.spyOn(registration, 'addEventListener');
  const { result } = renderHook(usePWA, { wrapper: strict });
  expect(container.register).toHaveBeenCalledTimes(2);
  await act(async () => { old.resolve(abandoned); live.resolve(registration); });
  expect(abandonedAdd).not.toHaveBeenCalled(); expect(activeAdd).toHaveBeenCalledTimes(1);
  act(() => container.dispatchEvent(new MessageEvent('message', { data: { type: 'UPDATE_AVAILABLE' } })));
  expect(result.current.isUpdateAvailable).toBe(true);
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
  other.mockClear(); container.dispatchEvent(new MessageEvent('message', { data: { type: 'UPDATE_AVAILABLE' } }));
  expect(other).toHaveBeenCalledTimes(1);
});

it('isolates cleanup for two simultaneous consumers sharing one registration', async () => {
  const remove = vi.spyOn(container, 'removeEventListener');
  const first = renderHook(usePWA); const second = renderHook(usePWA); await flush();
  first.unmount(); expect(remove).toHaveBeenCalledTimes(1);
  act(() => container.dispatchEvent(new MessageEvent('message', { data: { type: 'UPDATE_AVAILABLE' } })));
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
