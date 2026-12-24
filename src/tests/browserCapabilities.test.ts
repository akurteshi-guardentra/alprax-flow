import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useLazyLoading } from '@/hooks/use-lazy-loading';
import { useNetworkConditions } from '@/hooks/use-network-conditions';

const original = new Map(['connection', 'deviceMemory', 'hardwareConcurrency', 'onLine'].map(key => [key, Object.getOwnPropertyDescriptor(navigator, key)]));
function capability(key: string, value: unknown) {
  Object.defineProperty(navigator, key, { configurable: true, value });
}
afterEach(() => {
  for (const [key, descriptor] of original) {
    if (descriptor) Object.defineProperty(navigator, key, descriptor);
    else Reflect.deleteProperty(navigator, key);
  }
});

describe('optional browser capabilities', () => {
  it.each([
    [undefined, undefined, 8, 15],
    [undefined, 2, 8, 10],
    [undefined, 8, 2, 10],
    [{ saveData: true }, 8, 8, 10],
    [{ effectiveType: '3g' }, 8, 8, 10],
    [undefined, 0, 0, 15],
  ])('adapts list size without requiring a connection API (%j, %j, %j)', (connection, memory, cores, expected) => {
    capability('connection', connection);
    capability('deviceMemory', memory);
    capability('hardwareConcurrency', cores);
    const items = Array.from({ length: 30 }, (_, i) => i);
    const { result } = renderHook(() => useLazyLoading(items, { initialBatchSize: 15 }));
    expect(result.current.visibleItems).toHaveLength(expected);
  });

  it('handles offline transitions without connection metrics', () => {
    capability('connection', undefined);
    capability('onLine', true);
    const { result } = renderHook(() => useNetworkConditions());
    expect(result.current.connectionQuality).toBe('moderate');
    act(() => { capability('onLine', false); window.dispatchEvent(new Event('offline')); });
    expect(result.current.isOffline).toBe(true);
    expect(result.current.connectionQuality).toBe('poor');
  });

  it('updates on connection change and unsubscribes from the original object', () => {
    const connection = Object.assign(new EventTarget(), { effectiveType: '4g', downlink: 5, saveData: false });
    const remove = vi.spyOn(connection, 'removeEventListener');
    capability('connection', connection);
    capability('onLine', true);
    const { result, unmount } = renderHook(() => useNetworkConditions());
    expect(result.current.connectionQuality).toBe('good');
    act(() => { connection.saveData = true; connection.dispatchEvent(new Event('change')); });
    expect(result.current.isDataSaverEnabled).toBe(true);
    expect(result.current.connectionQuality).toBe('poor');
    capability('connection', new EventTarget());
    unmount();
    expect(remove).toHaveBeenCalledWith('change', expect.any(Function));
  });
});
