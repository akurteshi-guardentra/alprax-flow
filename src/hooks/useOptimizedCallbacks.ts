import { useLayoutEffect, useMemo, useRef, type DependencyList } from 'react';
import { useDebounce } from '@/utils/performance-optimization';

type CallbackMap = Record<string, (...args: never[]) => unknown>;
type OptimizedCallbacks<C extends CallbackMap> = {
  [K in keyof C]: (this: ThisParameterType<C[K]>, ...args: Parameters<C[K]>) => ReturnType<C[K]>;
};

/** Stable per-key callbacks invoke the latest committed implementation.
 * Dependencies remain accepted for compatibility; freshness no longer depends on them.
 * Removed callbacks and callbacks retained after unmount throw explicitly.
 */
export function useOptimizedCallbacks<C extends CallbackMap>(
  _dependencies: Record<string, unknown>,
  callbacks: C
): OptimizedCallbacks<C> {
  const committed = useRef<C | null>(null);
  const wrappers = useRef(new Map<string, (this: unknown, ...args: unknown[]) => unknown>());
  useLayoutEffect(() => {
    committed.current = callbacks;
    return () => { committed.current = null; };
  }, [callbacks]);

  return useMemo(() => {
    const entries = Object.keys(callbacks).map(key => {
      let wrapper = wrappers.current.get(key);
      if (!wrapper) {
        wrapper = function (this: unknown, ...args: unknown[]) {
          const current = committed.current;
          if (!current || !Object.prototype.hasOwnProperty.call(current, key)) {
            throw new Error(`Callback "${key}" is no longer mounted or available`);
          }
          return current[key].apply(this, args);
        };
        wrappers.current.set(key, wrapper);
      }
      return [key, wrapper];
    });
    // Every own callback key receives a forwarding wrapper preserving its receiver,
    // arguments and result; Object.fromEntries cannot express that mapped relationship.
    return Object.fromEntries(entries) as OptimizedCallbacks<C>;
  }, [callbacks]);
}

/** Trailing debounce returns void; deps are accepted for compatibility only.
 * The latest committed callback is automatic; changing delay cancels pending work.
 */
export function useDebouncedCallback<Args extends unknown[], This = unknown>(
  callback: (this: This, ...args: Args) => unknown,
  delay: number,
  _deps: DependencyList = []
): (this: This, ...args: Args) => void {
  return useDebounce(callback, delay);
}

/** Leading-only throttle, with no trailing invocation. deps are compatibility-only.
 * Delay changes reset the window; obsolete or unmounted handles are inert.
 */
export function useThrottledCallback<Args extends unknown[], This = unknown>(
  callback: (this: This, ...args: Args) => unknown,
  delay: number,
  _deps: DependencyList = []
): (this: This, ...args: Args) => void {
  const latest = useRef(callback);
  const committed = useRef<((this: This, ...args: Args) => void) | null>(null);
  useLayoutEffect(() => { latest.current = callback; }, [callback]);
  const throttled = useMemo(() => {
    let lastTime: number | null = null;
    return function (this: This, ...args: Args) {
      if (committed.current !== throttled) return;
      const now = Date.now();
      if (lastTime === null || now - lastTime >= delay || now < lastTime) {
        lastTime = now;
        latest.current.apply(this, args);
      }
    };
  }, [delay]);
  useLayoutEffect(() => {
    committed.current = throttled;
    return () => { committed.current = null; };
  }, [throttled]);
  return throttled;
}
