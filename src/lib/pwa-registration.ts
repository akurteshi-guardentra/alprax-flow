import { absoluteAppUrl, appBasePath } from '@/lib/app-base';

type Container = Pick<ServiceWorkerContainer, 'register' | 'getRegistration'>;
const registrations = new WeakMap<Container, Map<string, Promise<ServiceWorkerRegistration>>>();

export function pwaScope(base: string = import.meta.env.BASE_URL, origin: string = window.location.origin) {
  return absoluteAppUrl('/', origin, appBasePath(base));
}

export function registerAppWorker(container: Container, base: string = import.meta.env.BASE_URL, origin: string = window.location.origin): Promise<ServiceWorkerRegistration> {
  const scope = pwaScope(base, origin);
  let byScope = registrations.get(container);
  if (!byScope) { byScope = new Map(); registrations.set(container, byScope); }
  const existing = byScope.get(scope);
  if (existing) return existing;
  const operation = Promise.resolve().then(() => container.register(new URL('sw.js', scope).href, { scope }))
    .then(registration => {
      if (registration.scope !== scope) throw new Error('Unexpected service worker scope');
      return registration;
    });
  byScope.set(scope, operation);
  void operation.catch(() => { if (byScope.get(scope) === operation) byScope.delete(scope); });
  return operation;
}

export async function requestAppWorkerUpdate(container: Container, base: string = import.meta.env.BASE_URL, origin: string = window.location.origin, isCurrent: () => boolean = () => true): Promise<boolean> {
  const scope = pwaScope(base, origin);
  if (!isCurrent()) return false;
  const registration = await container.getRegistration(scope);
  if (!isCurrent() || registration?.scope !== scope || !registration.waiting
      || registration.waiting.scriptURL !== new URL('sw.js', scope).href) return false;
  registration.waiting.postMessage({ type: 'SKIP_WAITING' });
  return true;
}
