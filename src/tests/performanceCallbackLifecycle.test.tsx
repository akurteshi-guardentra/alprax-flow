import { StrictMode, type ReactNode } from 'react';
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { debounce, throttle, useDebounce, useThrottle } from '@/utils/performance-optimization';

const wrapper = ({ children }: { children: ReactNode }) => <StrictMode>{children}</StrictMode>;

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(1000); });
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); });

for (const [name, useTimer] of [['debounce', useDebounce], ['throttle', useThrottle]] as const) {
  describe(`${name} callback lifecycle`, () => {
    it('uses the latest committed callback for an already scheduled invocation', () => {
      const first = vi.fn(), second = vi.fn();
      const { result, rerender, unmount } = renderHook(({ callback, delay }) => useTimer(callback, delay), {
        initialProps: { callback: first, delay: 100 }, wrapper,
      });
      act(() => { result.current('first'); result.current('pending'); });
      first.mockClear();
      rerender({ callback: second, delay: 100 });
      act(() => { vi.advanceTimersByTime(100); });
      expect(first).not.toHaveBeenCalled();
      expect(second).toHaveBeenCalledExactlyOnceWith('pending');
      unmount();
    });

    it('cancels the old pending invocation when delay changes and uses the new delay', () => {
      const callback = vi.fn();
      const { result, rerender, unmount } = renderHook(({ delay }) => useTimer(callback, delay), { initialProps: { delay: 100 }, wrapper });
      act(() => { result.current('first'); result.current('old'); });
      callback.mockClear();
      rerender({ delay: 200 });
      act(() => { vi.advanceTimersByTime(100); });
      expect(callback).not.toHaveBeenCalled();
      act(() => { result.current('new leading'); result.current('new pending'); });
      callback.mockClear();
      act(() => { vi.advanceTimersByTime(199); });
      expect(callback).not.toHaveBeenCalled();
      act(() => { vi.advanceTimersByTime(1); });
      expect(callback).toHaveBeenCalledExactlyOnceWith('new pending');
      unmount();
    });

    it('cancels pending work on unmount', () => {
      const callback = vi.fn();
      const { result, unmount } = renderHook(() => useTimer(callback, 100), { wrapper });
      act(() => { result.current('first'); result.current('pending'); });
      callback.mockClear();
      unmount();
      act(() => { vi.advanceTimersByTime(100); });
      expect(callback).not.toHaveBeenCalled();
      expect(vi.getTimerCount()).toBe(0);
    });

    it('ignores a retained handle after its delay is replaced', () => {
      const callback = vi.fn();
      const { result, rerender, unmount } = renderHook(({ delay }) => useTimer(callback, delay), { initialProps: { delay: 100 }, wrapper });
      const oldHandle = result.current;
      rerender({ delay: 200 });
      act(() => { oldHandle('stale'); });
      expect(vi.getTimerCount()).toBe(0);
      act(() => { vi.advanceTimersByTime(200); });
      expect(callback).not.toHaveBeenCalled();
      unmount();
    });

    it('ignores a retained handle after unmount', () => {
      const callback = vi.fn();
      const { result, unmount } = renderHook(() => useTimer(callback, 100), { wrapper });
      const oldHandle = result.current;
      unmount();
      act(() => { oldHandle('stale'); });
      expect(vi.getTimerCount()).toBe(0);
      act(() => { vi.advanceTimersByTime(100); });
      expect(callback).not.toHaveBeenCalled();
    });

    it('preserves call receiver and argument tuple for the pending invocation', () => {
      const receiver = { label: 'receiver' };
      const calls: Array<{ receiver: unknown; number: number; text: string }> = [];
      function callback(this: typeof receiver, number: number, text: string) { calls.push({ receiver: this, number, text }); }
      const { result, unmount } = renderHook(() => useTimer(callback, 100));
      act(() => { result.current.call(receiver, 1, 'first'); result.current.call(receiver, 2, 'pending'); });
      calls.length = 0;
      act(() => { vi.advanceTimersByTime(100); });
      expect(calls).toEqual([{ receiver, number: 2, text: 'pending' }]);
      unmount();
    });
  });
}

it('raw throttle retains leading and first queued trailing arguments/receiver', () => {
  const first = { label: 'first' }, queued = { label: 'queued' };
  const calls: Array<[unknown, string]> = [];
  const callback = throttle(function(this: typeof first, value: string) { calls.push([this, value]); }, 100);
  callback.call(first, 'leading');
  callback.call(queued, 'first queued');
  callback.call(first, 'later ignored');
  expect(calls).toEqual([[first, 'leading']]);
  vi.advanceTimersByTime(100);
  expect(calls).toEqual([[first, 'leading'], [queued, 'first queued']]);
});

it('raw debounce retains latest trailing arguments and immediate-mode behavior', () => {
  const receiver = { value: 1 }, calls: Array<[unknown, string]> = [];
  const callback = debounce(function(this: typeof receiver, value: string) { calls.push([this, value]); }, 100);
  callback.call(receiver, 'discarded'); callback.call(receiver, 'latest');
  vi.advanceTimersByTime(100);
  expect(calls).toEqual([[receiver, 'latest']]);
  calls.length = 0;
  const immediate = debounce(function(this: typeof receiver, value: string) { calls.push([this, value]); }, 100, true);
  immediate.call(receiver, 'leading'); immediate.call(receiver, 'ignored');
  vi.advanceTimersByTime(100);
  expect(calls).toEqual([[receiver, 'leading']]);
  immediate.call(receiver, 'next');
  expect(calls).toEqual([[receiver, 'leading'], [receiver, 'next']]);
  immediate.cancel();
});

for (const [name, createTimer] of [['debounce', debounce], ['throttle', throttle]] as const) {
  it(`raw ${name} cancel drops pending work but permits reuse`, () => {
    const callback = vi.fn();
    const timer = createTimer(callback, 100);
    timer('initial'); timer('pending'); callback.mockClear();
    timer.cancel(); timer('fresh');
    vi.advanceTimersByTime(100);
    expect(callback).toHaveBeenCalledExactlyOnceWith('fresh');
    expect(vi.getTimerCount()).toBe(0);
  });
}
