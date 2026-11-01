import { StrictMode, useLayoutEffect } from 'react';
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useDeviceOrientation } from '@/hooks/use-device-orientation';
const permission = vi.fn<() => Promise<unknown>>();
function deferred() {
  let resolve!: (value: unknown) => void;
  const promise = new Promise<unknown>(yes => { resolve = yes; });
  return { promise, resolve };
}
function orientation(alpha = 15) {
  const event = new Event('deviceorientation');
  Object.assign(event, { alpha, beta: 20, gamma: 25, absolute: true });
  act(() => window.dispatchEvent(event));
}
beforeEach(() => {
  permission.mockReset().mockResolvedValue('granted');
  vi.stubGlobal('DeviceOrientationEvent', { requestPermission: permission });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it('never asks on mount, starts explicitly and stops owned tracking', async () => {
  const { result } = renderHook(useDeviceOrientation, { wrapper: StrictMode });
  expect(permission).not.toHaveBeenCalled();
  await act(async () => expect(await result.current.startListening()).toBe(true));
  orientation();
  expect(result.current.orientation?.alpha).toBe(15);
  act(() => result.current.stopListening());
  orientation(99);
  expect(result.current.orientation?.alpha).toBe(15);
});
it.each(['denied', true, null])('does not listen for non-granted permission %s', async value => {
  permission.mockResolvedValue(value);
  const { result } = renderHook(useDeviceOrientation);
  await act(async () => expect(await result.current.startListening()).toBe(false));
  orientation();
  expect(result.current.orientation).toBeNull();
  expect(result.current.isPermissionGranted).toBe(false);
});
it.each(['stop', 'unmount'] as const)('ignores a late grant after %s', async action => {
  const pending = deferred(); permission.mockReturnValue(pending.promise);
  const view = renderHook(useDeviceOrientation);
  let operation!: Promise<boolean>;
  act(() => { operation = view.result.current.startListening(); });
  if (action === 'stop') act(() => view.result.current.stopListening());
  else view.unmount();
  await act(async () => { pending.resolve('granted'); expect(await operation).toBe(false); });
  orientation();
  expect(view.result.current.orientation).toBeNull();
  expect(view.result.current.isPermissionGranted).toBe(false);
});
it('retained actions after unmount cannot request permission or listen', async () => {
  const view = renderHook(useDeviceOrientation); const retained = view.result.current;
  view.unmount();
  expect(await retained.startListening()).toBe(false);
  expect(await retained.requestPermission()).toBe(false);
  expect(permission).not.toHaveBeenCalled();
});
it('rejects the first StrictMode session pending grant but accepts the active one', async () => {
  const old = deferred(), active = deferred();
  permission.mockReturnValueOnce(old.promise).mockReturnValueOnce(active.promise);
  const operations: Promise<boolean>[] = [];
  const view = renderHook(() => {
    const value = useDeviceOrientation();
    const { startListening } = value;
    useLayoutEffect(() => { operations.push(startListening()); }, [startListening]);
    return value;
  }, { wrapper: StrictMode });
  await act(async () => { old.resolve('granted'); expect(await operations[0]).toBe(false); });
  orientation(); expect(view.result.current.orientation).toBeNull();
  await act(async () => { active.resolve('granted'); expect(await operations[1]).toBe(true); });
  orientation(); expect(view.result.current.orientation?.alpha).toBe(15);
});
it('cleans up one consumer without removing another or external listeners', async () => {
  const external = vi.fn(); window.addEventListener('deviceorientation', external);
  try {
    const first = renderHook(useDeviceOrientation), second = renderHook(useDeviceOrientation);
    await act(async () => { await first.result.current.startListening(); await second.result.current.startListening(); });
    first.unmount(); orientation();
    expect(second.result.current.orientation?.alpha).toBe(15);
    expect(external).toHaveBeenCalledOnce();
  } finally { window.removeEventListener('deviceorientation', external); }
});
it('handles missing support and the no-permission-method browser path', async () => {
  vi.stubGlobal('DeviceOrientationEvent', undefined);
  const missing = renderHook(useDeviceOrientation);
  expect(await missing.result.current.startListening()).toBe(false);
  missing.unmount();
  vi.stubGlobal('DeviceOrientationEvent', {});
  const available = renderHook(useDeviceOrientation);
  await act(async () => expect(await available.result.current.startListening()).toBe(true));
  expect(permission).not.toHaveBeenCalled();
});
it('handles null rejection with a generic log and no listener', async () => {
  permission.mockRejectedValue(null);
  const { result } = renderHook(useDeviceOrientation);
  await act(async () => expect(await result.current.startListening()).toBe(false));
  expect(console.error).toHaveBeenCalledExactlyOnceWith('Unable to request device orientation permission');
  orientation(); expect(result.current.orientation).toBeNull();
});

it('coalesces overlapping explicit starts into one permission result', async () => {
  const pending = deferred(); permission.mockReturnValue(pending.promise);
  const { result } = renderHook(useDeviceOrientation);
  let first!: Promise<boolean>, second!: Promise<boolean>;
  act(() => { first = result.current.startListening(); second = result.current.startListening(); });
  expect(permission).toHaveBeenCalledOnce();
  await act(async () => { pending.resolve('granted'); expect(await first).toBe(true); expect(await second).toBe(true); });
  expect(result.current.isPermissionGranted).toBe(true);
  orientation(); expect(result.current.orientation?.alpha).toBe(15);
});

it('old settlement cannot clear a newer generation pending permission', async () => {
  const old = deferred(), current = deferred();
  permission.mockReturnValueOnce(old.promise).mockReturnValueOnce(current.promise);
  const { result } = renderHook(useDeviceOrientation);
  let first!: Promise<boolean>, second!: Promise<boolean>, third!: Promise<boolean>;
  act(() => { first = result.current.startListening(); result.current.stopListening(); second = result.current.startListening(); });
  await act(async () => { old.resolve('denied'); expect(await first).toBe(false); });
  act(() => { third = result.current.startListening(); });
  expect(permission).toHaveBeenCalledTimes(2);
  await act(async () => { current.resolve('granted'); expect(await second).toBe(true); expect(await third).toBe(true); });
});
