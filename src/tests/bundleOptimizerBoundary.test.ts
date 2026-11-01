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
beforeEach(() => { vi.resetModules(); setMemory(undefined); });
afterEach(() => {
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
