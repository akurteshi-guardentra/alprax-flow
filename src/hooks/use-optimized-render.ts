import { useCallback, useMemo, useRef, useLayoutEffect } from 'react';
import { useDebounce } from '@/utils/performance-optimization';

// Event/post-layout callback: call only after the owning layout effect commits.
// Invocation during render or child layout setup is unsupported; the implementation
// remains unavailable during initial setup and callback replacement.
export function useStableCallback<Args extends unknown[], Result, This = unknown>(
  callback: (this: This, ...args: Args) => Result
): (this: This, ...args: Args) => Result {
  const committed = useRef<typeof callback | null>(null);
  useLayoutEffect(() => {
    committed.current = callback;
    return () => { committed.current = null; };
  }, [callback]);
  return useCallback(function (this: This, ...args: Args): Result {
    if (!committed.current) throw new Error('Callback is not committed or no longer mounted');
    return committed.current.apply(this, args);
  }, []);
}

// Memoize expensive calculations
export function useExpensiveCalculation<T>(
  calculation: () => T,
  dependencies: React.DependencyList
): T {
  return useMemo(() => {
    console.log('Expensive calculation running...');
    const start = performance.now();
    const result = calculation();
    const duration = performance.now() - start;
    
    if (duration > 5) {
      console.warn(`Expensive calculation took ${duration.toFixed(2)}ms`);
    }
    
    return result;
  }, dependencies);
}

// Debounced callbacks intentionally return void; pending work follows the delay lifetime.
export function useDebouncedCallback<Args extends unknown[], This = unknown>(
  callback: (this: This, ...args: Args) => unknown,
  delay: number
): (this: This, ...args: Args) => void {
  return useDebounce(callback, delay);
}

// Compare own enumerable string keys and values, independent of insertion order.
// Publish memo identity on commit only: suspended/abandoned renders cannot replace it.
export function useShallowMemo<T extends Record<string, unknown>>(obj: T): T {
  const committed = useRef<T | null>(null);
  const previous = committed.current;
  const keys = Object.keys(obj);
  const unchanged = previous !== null && keys.length === Object.keys(previous).length
    && keys.every(key => Object.prototype.hasOwnProperty.call(previous, key) && Object.is(previous[key], obj[key]));
  const memo = unchanged ? previous : obj;
  useLayoutEffect(() => { committed.current = memo; }, [memo]);
  return memo;
}

// Track render performance
export function useRenderTracker(componentName: string) {
  const renderCount = useRef(0);
  const lastRenderTime = useRef(performance.now());

  renderCount.current += 1;
  const currentTime = performance.now();
  const timeSinceLastRender = currentTime - lastRenderTime.current;
  lastRenderTime.current = currentTime;

  if (process.env.NODE_ENV === 'development') {
    console.log(`${componentName} render #${renderCount.current} (+${timeSinceLastRender.toFixed(2)}ms)`);
  }

  return {
    renderCount: renderCount.current,
    timeSinceLastRender
  };
}