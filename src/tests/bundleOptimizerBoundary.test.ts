import { afterEach, beforeEach, expect, it, vi } from 'vitest';

// No real page module is imported: those modules may construct network clients.
vi.mock('@/pages/Dashboard', () => ({ default: () => null }));
vi.mock('@/pages/Payments', () => ({ default: () => null }));
vi.mock('@/pages/Profile', () => ({ default: () => null }));
vi.mock('@/pages/Analytics', () => ({ default: () => null }));
vi.mock('@/pages/Settings', () => ({ default: () => null }));

const originalMemory = Object.getOwnPropertyDescriptor(performance, 'memory');
function setMemory(value: unknown) {
  Object.defineProperty(performance, 'memory', { configurable: true, value });
}
async function optimizer() {
  return (await import('@/utils/bundle-optimization')).bundleOptimizer;
}
let originalHeadNodes: Set<ChildNode>;
beforeEach(() => { vi.resetModules(); setMemory(undefined); originalHeadNodes = new Set(document.head.childNodes); });
afterEach(() => {
  document.head.childNodes.forEach(node => { if (!originalHeadNodes.has(node)) node.remove(); });
  vi.restoreAllMocks();
  if (originalMemory) Object.defineProperty(performance, 'memory', originalMemory);
  else Reflect.deleteProperty(performance, 'memory');
});

it.each(['constructor', 'toString', '__proto__', 'hasOwnProperty', 'unknown', ''])('does not preload inherited or unknown route %s', async route => {
  const bundle = await optimizer();
  await bundle.preloadRoute(route);
  expect(bundle.getStats().loadedChunks).toBe(0);
});

it.each(['dashboard', 'payments', 'profile', 'analytics', 'settings'])('retains known route %s behavior', async route => {
  const bundle = await optimizer();
  await bundle.preloadRoute(route);
  expect(bundle.getStats().loadedChunks).toBe(1);
  await bundle.preloadRoute(route);
  expect(bundle.getStats().loadedChunks).toBe(1);
});

it.each([
  undefined, null, {},
  { usedJSHeapSize: 'bad', totalJSHeapSize: 100, jsHeapSizeLimit: 100 },
  { usedJSHeapSize: NaN, totalJSHeapSize: 100, jsHeapSizeLimit: 100 },
  { usedJSHeapSize: Infinity, totalJSHeapSize: 100, jsHeapSizeLimit: 100 },
  { usedJSHeapSize: -1, totalJSHeapSize: 100, jsHeapSizeLimit: 100 },
  { usedJSHeapSize: 90, totalJSHeapSize: 100, jsHeapSizeLimit: 0 },
  { usedJSHeapSize: 90, totalJSHeapSize: 100, jsHeapSizeLimit: -1 },
  { usedJSHeapSize: 90, totalJSHeapSize: null, jsHeapSizeLimit: 100 },
  { usedJSHeapSize: Number.MAX_VALUE, totalJSHeapSize: Number.MAX_VALUE, jsHeapSizeLimit: Number.MIN_VALUE },
])('ignores unsupported or malformed heap data %#', async memory => {
  const bundle = await optimizer();
  await bundle.preloadRoute('dashboard');
  setMemory(memory);
  expect(bundle.getStats()).toEqual({ loadedChunks: 1, preloadedResources: 0 });
  expect(() => bundle.cleanupUnusedResources()).not.toThrow();
  expect(bundle.getStats().loadedChunks).toBe(1);
});

it('reports a valid ratio and retains the existing pressure threshold', async () => {
  const bundle = await optimizer();
  await bundle.preloadRoute('dashboard');
  setMemory({ usedJSHeapSize: 80, totalJSHeapSize: 100, jsHeapSizeLimit: 100 });
  expect(bundle.getStats().memoryUsage).toBe(0.8);
  bundle.cleanupUnusedResources();
  expect(bundle.getStats().loadedChunks).toBe(1);
  setMemory({ usedJSHeapSize: 90, totalJSHeapSize: 100, jsHeapSizeLimit: 100 });
  expect(bundle.getStats().memoryUsage).toBe(0.9);
  bundle.cleanupUnusedResources();
  expect(bundle.getStats().loadedChunks).toBe(0);
});

const resourceConfig = { css: ['/assets/owned.css'], js: [], images: [] };
function ownedLink() {
  const link = document.head.querySelector<HTMLLinkElement>('link[href="/assets/owned.css"]');
  if (!link) throw new Error('Expected owned preload link');
  return link;
}

it('preserves unrelated preload elements during cleanup', async () => {
  const external = document.createElement('link');
  external.rel = 'preload';
  external.href = '/assets/external.css';
  document.head.appendChild(external);
  const bundle = await optimizer();
  bundle.cleanupUnusedResources();
  expect(external.isConnected).toBe(true);
});

it('normalizes owned relative URLs and deduplicates pending and loaded requests', async () => {
  const bundle = await optimizer();
  await bundle.preloadResources(resourceConfig);
  const link = ownedLink();
  await bundle.preloadResources({ ...resourceConfig, css: [link.href] });
  expect(document.head.querySelectorAll('link[rel="preload"]')).toHaveLength(1);
  bundle.cleanupUnusedResources();
  expect(link.isConnected).toBe(true);
  expect(bundle.getStats().preloadedResources).toBe(0);
  link.dispatchEvent(new Event('load'));
  bundle.cleanupUnusedResources();
  expect(link.isConnected).toBe(true);
  expect(bundle.getStats().preloadedResources).toBe(1);
  await bundle.preloadResources(resourceConfig);
  expect(document.head.querySelectorAll('link[rel="preload"]')).toHaveLength(1);
});

it('removes only failed owned links and permits a fresh retry', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  const bundle = await optimizer();
  await bundle.preloadResources(resourceConfig);
  const failed = ownedLink();
  failed.dispatchEvent(new Event('error'));
  expect(failed.isConnected).toBe(false);
  expect(bundle.getStats().preloadedResources).toBe(0);
  await bundle.preloadResources(resourceConfig);
  const retry = ownedLink();
  expect(retry).not.toBe(failed);
  failed.dispatchEvent(new Event('load'));
  expect(bundle.getStats().preloadedResources).toBe(0);
  retry.dispatchEvent(new Event('load'));
  expect(bundle.getStats().preloadedResources).toBe(1);
});

it('forgets detached pending elements and preserves successful cache entries', async () => {
  const bundle = await optimizer();
  await bundle.preloadResources(resourceConfig);
  const detached = ownedLink();
  detached.remove();
  bundle.cleanupUnusedResources();
  detached.dispatchEvent(new Event('load'));
  expect(bundle.getStats().preloadedResources).toBe(0);
  await bundle.preloadResources(resourceConfig);
  const retry = ownedLink();
  retry.dispatchEvent(new Event('load'));
  retry.remove();
  bundle.cleanupUnusedResources();
  await bundle.preloadResources(resourceConfig);
  expect(bundle.getStats().preloadedResources).toBe(1);
  expect(document.head.querySelectorAll('link[rel="preload"]')).toHaveLength(0);
});
