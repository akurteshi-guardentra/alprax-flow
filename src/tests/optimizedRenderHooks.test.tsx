import { StrictMode, Suspense, startTransition, useLayoutEffect, type PropsWithChildren } from 'react';
import { act, cleanup, render, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, expectTypeOf, it, vi } from 'vitest';
import { useDebouncedCallback, useShallowMemo, useStableCallback } from '@/hooks/use-optimized-render';

const wrapper = ({ children }: PropsWithChildren) => <StrictMode><Suspense fallback={null}>{children}</Suspense></StrictMode>;
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

it('preserves stable callback identity, arguments, receiver and result with current committed state', () => {
  const { result, rerender, unmount } = renderHook(({ multiplier }) => useStableCallback(function (this: { offset: number }, amount: number, label: string) {
    return `${label}:${amount * multiplier + this.offset}`;
  }), { initialProps: { multiplier: 2 }, wrapper });
  const callback = result.current;
  expectTypeOf(callback).parameters.toEqualTypeOf<[amount: number, label: string]>();
  expectTypeOf(callback).returns.toEqualTypeOf<string>();
  expect(callback.call({ offset: 1 }, 3, 'x')).toBe('x:7');
  rerender({ multiplier: 4 });
  expect(result.current).toBe(callback);
  expect(callback.call({ offset: 1 }, 3, 'x')).toBe('x:13');
  unmount(); expect(() => callback.call({ offset: 1 }, 3, 'x')).toThrow('no longer mounted');
});

it('does not expose a callback from a suspended transition', () => {
  const pending = new Promise<never>(() => {});
  const { result, rerender } = renderHook(({ value, suspend }) => {
    const callback = useStableCallback(() => value);
    if (suspend) throw pending;
    return callback;
  }, { initialProps: { value: 'committed', suspend: false }, wrapper });
  const callback = result.current;
  act(() => { startTransition(() => rerender({ value: 'uncommitted', suspend: true })); });
  expect(callback()).toBe('committed');
});

it('keeps shallow identity for the same keys and values in different insertion order', () => {
  const initial = { first: 1, second: 2 };
  const { result, rerender } = renderHook(({ value }) => useShallowMemo(value), { initialProps: { value: initial }, wrapper });
  rerender({ value: { second: 2, first: 1 } });
  expect(result.current).toBe(initial);
});

it('changes memo identity for renamed, added and removed own keys', () => {
  const initial: Record<string, number> = { old: 1 };
  const { result, rerender } = renderHook(({ value }) => useShallowMemo(value), { initialProps: { value: initial }, wrapper });
  const renamed = { new: 1 }; rerender({ value: renamed }); expect(result.current).toBe(renamed);
  const added = { new: 1, extra: 2 }; rerender({ value: added }); expect(result.current).toBe(added);
  const removed = { new: 1 }; rerender({ value: removed }); expect(result.current).toBe(removed);
});

it('uses Object.is for NaN and signed zero', () => {
  const initial = { value: NaN };
  const { result, rerender } = renderHook(({ value }) => useShallowMemo(value), { initialProps: { value: initial }, wrapper });
  rerender({ value: { value: NaN } }); expect(result.current).toBe(initial);
  const positive = { value: 0 }; rerender({ value: positive }); expect(result.current).toBe(positive);
  const negative = { value: -0 }; rerender({ value: negative }); expect(result.current).toBe(negative);
});

it('does not publish a memo object from an abandoned render', () => {
  const pending = new Promise<never>(() => {});
  const initial = { value: 1 };
  const { result, rerender } = renderHook(({ value, suspend }) => {
    const memo = useShallowMemo(value);
    if (suspend) throw pending;
    return memo;
  }, { initialProps: { value: initial, suspend: false }, wrapper });
  const abandoned = { value: 2 };
  act(() => { startTransition(() => rerender({ value: abandoned, suspend: true })); });
  expect(result.current).toBe(initial);
  const next = { value: 2 }; rerender({ value: next, suspend: false });
  expect(result.current).toBe(next); expect(result.current).not.toBe(abandoned);
});

it('debounces with latest committed callback, receiver and arguments and returns void', () => {
  const calls = vi.fn();
  const { result, rerender } = renderHook(({ version }) => useDebouncedCallback(function (this: { id: number }, value: string) {
    calls(this.id, value, version); return 42;
  }, 100), { initialProps: { version: 1 }, wrapper });
  expectTypeOf(result.current).returns.toEqualTypeOf<void>();
  expect(result.current.call({ id: 1 }, 'old')).toBeUndefined();
  act(() => { vi.advanceTimersByTime(50); });
  result.current.call({ id: 2 }, 'new'); rerender({ version: 2 });
  act(() => { vi.advanceTimersByTime(100); });
  expect(calls).toHaveBeenCalledExactlyOnceWith(2, 'new', 2);
});

it('cancels debounce on delay replacement and unmount and disables retained handles', () => {
  const calls = vi.fn();
  const { result, rerender, unmount } = renderHook(({ delay }) => useDebouncedCallback(calls, delay), { initialProps: { delay: 100 }, wrapper });
  const old = result.current; old(); rerender({ delay: 200 }); old();
  act(() => { vi.advanceTimersByTime(300); }); expect(calls).not.toHaveBeenCalled();
  const current = result.current; current(); unmount(); current();
  act(() => { vi.advanceTimersByTime(300); });
  expect(calls).not.toHaveBeenCalled(); expect(vi.getTimerCount()).toBe(0);
});

it('rejects child layout setup calls until the owning callback effect commits', () => {
  const failures: string[] = [];
  let retained: (() => number) | undefined;
  function Child({ callback, version }: { callback: () => number; version: number }) {
    useLayoutEffect(() => {
      retained = callback;
      try { callback(); } catch (error) { failures.push(error instanceof Error ? error.message : 'unexpected'); }
    }, [callback, version]);
    return null;
  }
  function Parent({ version }: { version: number }) {
    const callback = useStableCallback(() => version);
    return <Child callback={callback} version={version} />;
  }
  const view = render(<Parent version={1} />, { wrapper });
  expect(failures.length).toBeGreaterThan(0);
  expect(failures.every(message => message.includes('not committed'))).toBe(true);
  expect(retained?.()).toBe(1);
  const initialFailures = failures.length;
  view.rerender(<Parent version={2} />);
  expect(failures).toHaveLength(initialFailures + 1);
  expect(retained?.()).toBe(2);
});
