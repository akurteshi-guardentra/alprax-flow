import { StrictMode, type PropsWithChildren } from 'react';
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, expectTypeOf, it, vi } from 'vitest';
import { useDebouncedCallback, useOptimizedCallbacks, useThrottledCallback } from '@/hooks/useOptimizedCallbacks';

const strictWrapper = ({ children }: PropsWithChildren) => <StrictMode>{children}</StrictMode>;

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(0); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('optimized callback maps', () => {
  it('preserves tuples, receivers and results while refreshing stable wrappers', () => {
    const { result, rerender, unmount } = renderHook(({ multiplier }) => useOptimizedCallbacks({}, {
      calculate(this: { offset: number }, amount: number, label: string) {
        return `${label}:${amount * multiplier + this.offset}`;
      },
    }), { initialProps: { multiplier: 2 }, wrapper: strictWrapper });
    const retained = result.current.calculate;
    expectTypeOf(retained).parameters.toEqualTypeOf<[amount: number, label: string]>();
    expectTypeOf(retained).returns.toEqualTypeOf<string>();
    expect(retained.call({ offset: 1 }, 3, 'x')).toBe('x:7');
    rerender({ multiplier: 4 });
    expect(result.current.calculate).toBe(retained);
    expect(retained.call({ offset: 1 }, 3, 'x')).toBe('x:13');
    unmount();
    expect(() => retained.call({ offset: 0 }, 1, 'x')).toThrow('no longer mounted');
  });

  it('rejects a removed key and exposes added keys', () => {
    const { result, rerender } = renderHook(({ active }) => {
      const callbacks: Record<string, () => string> = active ? { toString: () => 'a' } : { second: () => 'b' };
      return useOptimizedCallbacks({ active }, callbacks);
    }, { initialProps: { active: true }, wrapper: strictWrapper });
    const first = result.current.toString;
    rerender({ active: false });
    expect(Object.prototype.hasOwnProperty.call(result.current, 'toString')).toBe(false);
    expect(result.current.second()).toBe('b');
    expect(() => first()).toThrow('no longer mounted');
  });
});

describe('debounced callback adapter', () => {
  it('uses the latest committed callback, receiver and latest arguments', () => {
    const calls = vi.fn();
    const { result, rerender } = renderHook(({ version }) => useDebouncedCallback(function (this: { id: number }, value: string) {
      calls(this.id, value, version);
      return 42;
    }, 100, []), { initialProps: { version: 1 }, wrapper: strictWrapper });
    expectTypeOf(result.current).returns.toEqualTypeOf<void>();
    expect(result.current.call({ id: 1 }, 'old')).toBeUndefined();
    act(() => { vi.advanceTimersByTime(50); });
    result.current.call({ id: 2 }, 'new');
    rerender({ version: 2 });
    act(() => { vi.advanceTimersByTime(99); });
    expect(calls).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(1); });
    expect(calls).toHaveBeenCalledExactlyOnceWith(2, 'new', 2);
  });

  it('cancels replaced and unmounted timers and disables retained handles', () => {
    const calls = vi.fn();
    const { result, rerender, unmount } = renderHook(({ delay }) => useDebouncedCallback(calls, delay), { initialProps: { delay: 100 }, wrapper: strictWrapper });
    const old = result.current;
    old();
    rerender({ delay: 200 });
    old();
    act(() => { vi.advanceTimersByTime(300); });
    expect(calls).not.toHaveBeenCalled();
    const current = result.current;
    current();
    unmount();
    current();
    act(() => { vi.advanceTimersByTime(300); });
    expect(calls).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('leading-only throttle', () => {
  it('runs immediately even at epoch zero and never schedules a trailing call', () => {
    const calls = vi.fn();
    const { result } = renderHook(() => useThrottledCallback(calls, 100), { wrapper: strictWrapper });
    expectTypeOf(result.current).returns.toEqualTypeOf<void>();
    result.current('first');
    result.current('suppressed');
    act(() => { vi.advanceTimersByTime(100); });
    expect(calls).toHaveBeenCalledExactlyOnceWith('first');
    result.current('next');
    expect(calls).toHaveBeenLastCalledWith('next');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('refreshes callbacks without resetting the window and preserves receivers', () => {
    const calls = vi.fn();
    const { result, rerender } = renderHook(({ version }) => useThrottledCallback(function (this: { id: number }, value: string) {
      calls(this.id, value, version);
    }, 100, []), { initialProps: { version: 1 }, wrapper: strictWrapper });
    const retained = result.current;
    retained.call({ id: 1 }, 'first');
    rerender({ version: 2 });
    expect(result.current).toBe(retained);
    retained.call({ id: 2 }, 'suppressed');
    expect(calls).toHaveBeenCalledTimes(1);
    act(() => { vi.advanceTimersByTime(100); });
    retained.call({ id: 3 }, 'next');
    expect(calls).toHaveBeenLastCalledWith(3, 'next', 2);
  });

  it('resets on delay changes and disables replaced and unmounted handles', () => {
    const calls = vi.fn();
    const { result, rerender, unmount } = renderHook(({ delay }) => useThrottledCallback(calls, delay), { initialProps: { delay: 100 }, wrapper: strictWrapper });
    const old = result.current;
    old('first');
    rerender({ delay: 200 });
    old('stale');
    const current = result.current;
    current('fresh');
    unmount();
    act(() => { vi.advanceTimersByTime(500); });
    current('unmounted');
    expect(calls.mock.calls).toEqual([['first'], ['fresh']]);
  });
});

