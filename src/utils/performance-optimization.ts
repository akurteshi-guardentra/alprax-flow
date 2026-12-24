import { useCallback, useRef, useMemo, useLayoutEffect } from 'react'
import { MemoryManager } from './memory-management'

interface CancelableCallback<Args extends unknown[], This> {
  (this: This, ...args: Args): void
  cancel(): void
}

// Throttle function for performance optimization
export function throttle<Args extends unknown[], This = unknown>(
  func: (this: This, ...args: Args) => unknown,
  wait: number
): CancelableCallback<Args, This> {
  let timeout: ReturnType<typeof setTimeout> | null = null
  let previous = 0

  const throttled = function (this: This, ...args: Args) {
    const now = Date.now()
    const remaining = wait - (now - previous)

    if (remaining <= 0 || remaining > wait) {
      if (timeout) {
        clearTimeout(timeout)
        timeout = null
      }
      previous = now
      func.apply(this, args)
    } else if (!timeout) {
      timeout = setTimeout(() => {
        previous = Date.now()
        timeout = null
        func.apply(this, args)
      }, remaining)
    }
  }
  return Object.assign(throttled, { cancel() {
    if (timeout) clearTimeout(timeout)
    timeout = null
    previous = 0
  } })
}

// Debounce function for performance optimization
export function debounce<Args extends unknown[], This = unknown>(
  func: (this: This, ...args: Args) => unknown,
  wait: number,
  immediate = false
): CancelableCallback<Args, This> {
  let timeout: ReturnType<typeof setTimeout> | null = null

  const debounced = function (this: This, ...args: Args) {
    const callNow = immediate && !timeout

    const later = () => {
      timeout = null
      if (!immediate) func.apply(this, args)
    }

    if (timeout) clearTimeout(timeout)
    timeout = setTimeout(later, wait)

    if (callNow) func.apply(this, args)
  }
  return Object.assign(debounced, { cancel() {
    if (timeout) clearTimeout(timeout)
    timeout = null
  } })
}

// React hook for throttling callbacks. Timer lifetime follows the committed delay.
export function useThrottle<Args extends unknown[], This = unknown>(
  callback: (this: This, ...args: Args) => unknown,
  delay: number
): (this: This, ...args: Args) => void {
  const latestCallback = useRef(callback)
  const committedScheduler = useRef<CancelableCallback<Args, This> | null>(null)
  useLayoutEffect(() => { latestCallback.current = callback }, [callback])
  const throttled = useMemo(() => throttle(function (this: This, ...args: Args) {
    latestCallback.current.apply(this, args)
  }, delay), [delay])
  useLayoutEffect(() => {
    committedScheduler.current = throttled
    return () => {
      if (committedScheduler.current === throttled) committedScheduler.current = null
      throttled.cancel()
    }
  }, [throttled])
  return useMemo(() => function (this: This, ...args: Args) {
    if (committedScheduler.current === throttled) throttled.apply(this, args)
  }, [throttled])
}

// React hook for debouncing callbacks. Only committed callbacks are observable.
export function useDebounce<Args extends unknown[], This = unknown>(
  callback: (this: This, ...args: Args) => unknown,
  delay: number
): (this: This, ...args: Args) => void {
  const latestCallback = useRef(callback)
  const committedScheduler = useRef<CancelableCallback<Args, This> | null>(null)
  useLayoutEffect(() => { latestCallback.current = callback }, [callback])
  const debounced = useMemo(() => debounce(function (this: This, ...args: Args) {
    latestCallback.current.apply(this, args)
  }, delay), [delay])
  useLayoutEffect(() => {
    committedScheduler.current = debounced
    return () => {
      if (committedScheduler.current === debounced) committedScheduler.current = null
      debounced.cancel()
    }
  }, [debounced])
  return useMemo(() => function (this: This, ...args: Args) {
    if (committedScheduler.current === debounced) debounced.apply(this, args)
  }, [debounced])
}

// Hook to optimize expensive calculations
export function useOptimizedMemo<T>(
  factory: () => T,
  deps: React.DependencyList | undefined,
  isExpensive: boolean = true
): T {
  return useMemo(() => {
    if (!isExpensive) return factory()
    
    const start = performance.now()
    const result = factory()
    const end = performance.now()
    
    if (end - start > 16) { // More than one frame
      console.warn(`Expensive calculation detected: ${end - start}ms`)
    }
    
    return result
  }, deps)
}

// Performance monitoring for component renders
export function useRenderPerformance(componentName: string) {
  const renderCount = useRef(0)
  const lastRenderTime = useRef(performance.now())
  
  renderCount.current += 1
  
  const currentTime = performance.now()
  const timeSinceLastRender = currentTime - lastRenderTime.current
  lastRenderTime.current = currentTime
  
  // Log slow renders (more than 16ms)
  if (timeSinceLastRender > 16 && renderCount.current > 1) {
    console.warn(
      `Slow render detected in ${componentName}: ${timeSinceLastRender.toFixed(2)}ms`
    )
  }
  
  return {
    renderCount: renderCount.current,
    timeSinceLastRender
  }
}

// Memory usage monitoring
export function useMemoryMonitor() {
  const checkMemoryUsage = useCallback(() => {
    const memory = MemoryManager.getMemoryInfo()
    if (memory && memory.jsHeapSizeLimit > 0) {
      const usedMB = memory.usedJSHeapSize / 1024 / 1024
      const totalMB = memory.totalJSHeapSize / 1024 / 1024
      const limitMB = memory.jsHeapSizeLimit / 1024 / 1024
      const usage = (usedMB / limitMB) * 100
      if (usage > 70) console.warn(`High memory usage detected: ${usage.toFixed(1)}%`)
      return { used: usedMB, total: totalMB, limit: limitMB, percentage: usage }
    }

    return null
  }, [])
  
  return { checkMemoryUsage }
}

// Bundle size analyzer
export function analyzeBundleSize() {
  if ('performance' in window && 'getEntriesByType' in performance) {
    const resources = performance.getEntriesByType('resource') as PerformanceResourceTiming[]
    
    const jsResources = resources.filter(resource => 
      resource.name.includes('.js') && !resource.name.includes('node_modules')
    )
    
    const totalSize = jsResources.reduce((total, resource) => {
      return total + (resource.transferSize || 0)
    }, 0)
    
    const totalSizeMB = totalSize / 1024 / 1024
    
    if (totalSizeMB > 2) {
      console.warn(`Large bundle detected: ${totalSizeMB.toFixed(2)}MB`)
    }
    
    return {
      totalSize: totalSizeMB,
      resources: jsResources.length
    }
  }
  
  return null
}
