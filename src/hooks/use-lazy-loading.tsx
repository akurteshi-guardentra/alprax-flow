import type { CapabilityNavigator } from '@/types/browser-capabilities';
import { useState, useCallback, useRef, useEffect } from 'react';

interface UseLazyLoadingOptions {
  initialBatchSize?: number;
  batchIncrement?: number;
  maxItems?: number;
  loadingTriggerDistance?: number;
}

/**
 * A hook for lazy loading items in a list as the user scrolls
 * Optimized for handling large transaction lists on mobile
 */
export function useLazyLoading<T>(
  items: T[],
  {
    initialBatchSize = 20,
    batchIncrement = 10,
    maxItems = 100,
    loadingTriggerDistance = 300
  }: UseLazyLoadingOptions = {}
) {
  // Try to detect data saver mode for smarter batch sizing
  const [isDataSaver, setIsDataSaver] = useState(false);
  const [isLowEndDevice, setIsLowEndDevice] = useState(false);
  
  // Adjust batch sizes based on device capabilities
  const effectiveInitialBatch = isDataSaver || isLowEndDevice 
    ? Math.min(initialBatchSize, 10) // Smaller initial batch for data saving
    : initialBatchSize;
    
  const effectiveBatchIncrement = isDataSaver || isLowEndDevice
    ? Math.min(batchIncrement, 5) // Smaller increments for data saving 
    : batchIncrement;
  
  const [visibleCount, setVisibleCount] = useState(effectiveInitialBatch);
  const [hasMore, setHasMore] = useState(true);
  const loadingRef = useRef<HTMLDivElement>(null);
  const scrollContainerRef = useRef<HTMLElement | null>(null);
  
  // Detect data saver and device capabilities
  useEffect(() => {
    try {
      const capabilities = navigator as CapabilityNavigator;
      const connection = capabilities.connection;
      setIsDataSaver(connection?.saveData === true);
      const isSlowConnection = ['slow-2g', '2g', '3g'].includes(connection?.effectiveType ?? '');
      const memory = capabilities.deviceMemory;
      const cores = capabilities.hardwareConcurrency;
      const isLowMemory = typeof memory === 'number' && memory > 0 && memory < 4;
      const isLowCPU = typeof cores === 'number' && cores > 0 && cores < 4;
      setIsLowEndDevice(isSlowConnection || isLowMemory || isLowCPU);
    } catch (e) {
      console.error('Error detecting device capabilities:', e);
    }
  }, []);
  
  // Get the currently visible items
  const visibleItems = items?.slice(0, Math.min(visibleCount, items?.length || 0)) || [];
    // Load more items when triggered
  const loadMore = useCallback(() => {
    if (!hasMore) return;
    
    const nextVisibleCount = visibleCount + (isDataSaver || isLowEndDevice ? effectiveBatchIncrement : batchIncrement);
    setVisibleCount(nextVisibleCount);
    
    // Check if we've reached the maximum or end of items
    if (nextVisibleCount >= maxItems || nextVisibleCount >= (items?.length || 0)) {
      setHasMore(false);
    }
  }, [visibleCount, batchIncrement, effectiveBatchIncrement, hasMore, items, maxItems, isDataSaver, isLowEndDevice]);
    // Reset if items array changes
  useEffect(() => {
    setVisibleCount(isDataSaver || isLowEndDevice ? effectiveInitialBatch : initialBatchSize);
    setHasMore((items?.length || 0) > (isDataSaver || isLowEndDevice ? effectiveInitialBatch : initialBatchSize));
  }, [items, initialBatchSize, effectiveInitialBatch, isDataSaver, isLowEndDevice]);
  
  // Setup intersection observer to detect when user scrolls near the bottom
  useEffect(() => {
    if (!loadingRef.current || !hasMore) return;
    
    const observer = new IntersectionObserver(
      (entries) => {
        const [entry] = entries;
        if (entry.isIntersecting) {
          loadMore();
        }
      },
      {
        root: scrollContainerRef.current,
        rootMargin: `0px 0px ${loadingTriggerDistance}px 0px`,
        threshold: 0.1
      }
    );
    
    observer.observe(loadingRef.current);
    
    return () => {
      observer.disconnect();
    };
  }, [loadMore, hasMore, loadingTriggerDistance]);
  
  // Connect to a scroll container (should be the scrollable parent)
  const connectScrollContainer = useCallback((element: HTMLElement | null) => {
    scrollContainerRef.current = element;
  }, []);
  
  return {
    visibleItems,
    loadingRef,
    hasMore,
    loadMore,
    connectScrollContainer
  };
}
