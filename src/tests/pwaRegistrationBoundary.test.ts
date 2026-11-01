import { expect, it, vi } from 'vitest';
import { pwaScope, registerAppWorker, requestAppWorkerUpdate } from '@/lib/pwa-registration';
const origin = 'https://fixture.invalid';
function fixture(scope = origin + '/alprax-flow/') {
  const postMessage = vi.fn();
  const waiting = Object.assign(new EventTarget(), { scriptURL: scope + 'sw.js', postMessage, state: 'installed' as const, onstatechange: null, onerror: null });
  const registration: ServiceWorkerRegistration = Object.assign(new EventTarget(), {
    scope, waiting, active: null, installing: null, onupdatefound: null, updateViaCache: 'imports' as const,
    navigationPreload: { enable: vi.fn(), disable: vi.fn(), getState: vi.fn(), setHeaderValue: vi.fn() },
    pushManager: { getSubscription: vi.fn(), permissionState: vi.fn(), subscribe: vi.fn() },
    getNotifications: vi.fn(), showNotification: vi.fn(), unregister: vi.fn(), update: vi.fn(),
  });
  const container = { register: vi.fn<ServiceWorkerContainer['register']>().mockResolvedValue(registration), getRegistration: vi.fn<ServiceWorkerContainer['getRegistration']>().mockResolvedValue(registration) };
  return { registration, container, postMessage };
}
it.each(['/', '/alprax-flow/'])('registers exactly once for concurrent callers at %s', async base => {
  const { container } = fixture(origin + base);
  const first = registerAppWorker(container, base, origin), second = registerAppWorker(container, base, origin);
  expect(first).toBe(second); await first;
  expect(container.register).toHaveBeenCalledExactlyOnceWith(origin + base + 'sw.js', { scope: origin + base });
});
it('retries rejected registration and rejects an ancestor scope', async () => {
  const { container, registration } = fixture();
  container.register.mockRejectedValueOnce(null);
  await expect(registerAppWorker(container, '/alprax-flow/', origin)).rejects.toBeNull();
  container.register.mockResolvedValueOnce({ ...registration, scope: origin + '/' });
  await expect(registerAppWorker(container, '/alprax-flow/', origin)).rejects.toThrow('Unexpected service worker scope');
  await expect(registerAppWorker(container, '/alprax-flow/', origin)).resolves.toBe(registration);
  expect(container.register).toHaveBeenCalledTimes(3);
});
it('keeps separate containers and application bases isolated', async () => {
  const a = fixture(), b = fixture();
  await registerAppWorker(a.container, '/alprax-flow/', origin);
  await registerAppWorker(b.container, '/alprax-flow/', origin);
  a.container.register.mockResolvedValueOnce({ ...a.registration, scope: origin + '/other/' });
  await registerAppWorker(a.container, '/other/', origin);
  expect(a.container.register).toHaveBeenCalledTimes(2); expect(b.container.register).toHaveBeenCalledOnce();
});
it.each(['//external/', '/bad/../', '/missing-slash', 'https://external/'])('rejects invalid base %s before register', base => {
  const { container } = fixture();
  expect(() => registerAppWorker(container, base, origin)).toThrow();
  expect(container.register).not.toHaveBeenCalled();
});
it('requests update only from the exact own scope and script', async () => {
  const { container, postMessage, registration } = fixture();
  expect(await requestAppWorkerUpdate(container, '/alprax-flow/', origin)).toBe(true);
  expect(container.getRegistration).toHaveBeenCalledWith(pwaScope('/alprax-flow/', origin));
  expect(postMessage).toHaveBeenCalledExactlyOnceWith({ type: 'SKIP_WAITING' });
  postMessage.mockClear();
  container.getRegistration.mockResolvedValueOnce({ ...registration, scope: origin + '/' });
  expect(await requestAppWorkerUpdate(container, '/alprax-flow/', origin)).toBe(false);
  container.getRegistration.mockResolvedValueOnce({ ...registration, waiting: { ...registration.waiting, scriptURL: origin + '/other/sw.js' } as ServiceWorker });
  expect(await requestAppWorkerUpdate(container, '/alprax-flow/', origin)).toBe(false);
  expect(postMessage).not.toHaveBeenCalled();
});
it('suppresses pending update after scope cleanup and handles no waiting worker', async () => {
  const { container, registration, postMessage } = fixture();
  let resolve!: (value: ServiceWorkerRegistration) => void;
  container.getRegistration.mockReturnValueOnce(new Promise(done => { resolve = done; }));
  let current = true;
  const operation = requestAppWorkerUpdate(container, '/alprax-flow/', origin, () => current);
  current = false; resolve(registration); expect(await operation).toBe(false);
  container.getRegistration.mockResolvedValueOnce({ ...registration, waiting: null });
  expect(await requestAppWorkerUpdate(container, '/alprax-flow/', origin)).toBe(false);
  expect(postMessage).not.toHaveBeenCalled();
});
