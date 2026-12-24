import type { CapabilityNavigator } from '@/types/browser-capabilities';
import { useState, useEffect } from 'react';

/**
 * Connection quality types
 */
export type ConnectionQuality = 'unknown' | 'poor' | 'moderate' | 'good';

/**
 * Network connection information
 */
export interface NetworkConditions {
  connectionQuality: ConnectionQuality;
  isDataSaverEnabled: boolean;
  connectionType: string | null;
  effectiveType: string | null;
  downlinkSpeed: number | null;
  rtt: number | null; // Round-trip time in ms
  isOffline: boolean;
  isOnline: boolean; // Convenience property, opposite of isOffline
}

/**
 * Hook for detecting and monitoring network connection conditions
 * Useful for adaptive content loading strategies on mobile
 */
export function useNetworkConditions(): NetworkConditions {  const [networkConditions, setNetworkConditions] = useState<NetworkConditions>({
    connectionQuality: 'unknown',
    isDataSaverEnabled: false,
    connectionType: null,
    effectiveType: null,
    downlinkSpeed: null,
    rtt: null,
    isOffline: !navigator.onLine,
    isOnline: navigator.onLine,
  });

  useEffect(() => {
    const connection = (navigator as CapabilityNavigator).connection;

    // Function to determine connection quality based on available metrics
    const determineConnectionQuality = (): ConnectionQuality => {
      if (!navigator.onLine || (connection && connection.saveData)) {
        return 'poor';
      }

      if (!connection) {
        return navigator.onLine ? 'moderate' : 'poor';
      }
      const { effectiveType, downlink, rtt } = connection;

      // High speed connection
      if (
        (effectiveType === '4g' && downlink >= 2) ||
        (rtt && rtt < 100 && downlink >= 1.5)
      ) {
        return 'good';
      }

      // Medium speed connection
      if (
        effectiveType === '4g' ||
        effectiveType === '3g' && downlink >= 0.7 ||
        (rtt && rtt < 250 && downlink >= 0.5)
      ) {
        return 'moderate';
      }

      // Everything else is considered poor
      return 'poor';
    };

    // Function to update connection state
    const updateConnectionStatus = () => {
      try {
        // Set offline status
        const isOffline = !navigator.onLine;
        const isOnline = navigator.onLine;
        if ('connection' in navigator && connection) {
          const { effectiveType, type, saveData, downlink, rtt } = connection;
          setNetworkConditions({
            connectionQuality: determineConnectionQuality(),
            isDataSaverEnabled: !!saveData,
            connectionType: type || null,
            effectiveType: effectiveType || null,
            downlinkSpeed: typeof downlink === 'number' ? downlink : null,
            rtt: typeof rtt === 'number' ? rtt : null,
            isOffline,
            isOnline
          });
        } else {
          // Fallback for browsers without connection API
          setNetworkConditions(prev => ({
            ...prev,
            connectionQuality: navigator.onLine ? 'moderate' : 'poor',
            isOffline,
            isOnline
          }));
        }
      } catch (e) {
        console.error('Error detecting network conditions:', e);
      }
    };

    // Initial status check
    updateConnectionStatus();

    // Capture the subscribed object so cleanup removes the same listener.
    connection?.addEventListener?.('change', updateConnectionStatus);

    // Listen for online/offline events
    window.addEventListener('online', updateConnectionStatus);
    window.addEventListener('offline', updateConnectionStatus);

    // Cleanup
    return () => {
      connection?.removeEventListener?.('change', updateConnectionStatus);
      window.removeEventListener('online', updateConnectionStatus);
      window.removeEventListener('offline', updateConnectionStatus);
    };
  }, []);

  return networkConditions;
}
