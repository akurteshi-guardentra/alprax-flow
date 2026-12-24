import { useState, useLayoutEffect, useCallback, useRef } from 'react';

export interface DeviceOrientation {
  alpha: number | null; // Z-axis rotation (0-360)
  beta: number | null;  // X-axis rotation (-180 to 180)
  gamma: number | null; // Y-axis rotation (-90 to 90)
  absolute: boolean;
}

export interface OrientationState {
  orientation: DeviceOrientation | null;
  isSupported: boolean;
  isPermissionGranted: boolean;
  portrait: boolean;
  landscape: boolean;
}

type PermissionOrientationConstructor = typeof DeviceOrientationEvent & {
  requestPermission?: () => Promise<unknown>;
};

export function useDeviceOrientation() {
  const session = useRef<object | null>(null);
  const generation = useRef(0);
  const pendingPermission = useRef<Promise<boolean> | null>(null);
  const [state, setState] = useState<OrientationState>({
    orientation: null,
    isSupported: typeof DeviceOrientationEvent !== 'undefined',
    isPermissionGranted: false,
    portrait: window.innerHeight > window.innerWidth,
    landscape: window.innerWidth > window.innerHeight
  });

  const handleOrientationChange = useCallback((event: DeviceOrientationEvent) => {
    if (!session.current) return;
    setState(prev => ({
      ...prev,
      orientation: {
        alpha: event.alpha,
        beta: event.beta,
        gamma: event.gamma,
        absolute: event.absolute
      }
    }));
  }, []);

  const handleScreenOrientationChange = useCallback(() => {
    if (!session.current) return;
    setState(prev => ({
      ...prev,
      portrait: window.innerHeight > window.innerWidth,
      landscape: window.innerWidth > window.innerHeight
    }));
  }, []);

  const requestPermission = useCallback((): Promise<boolean> => {
    const activeSession = session.current;
    const activeGeneration = generation.current;
    if (!state.isSupported || !activeSession) return Promise.resolve(false);
    if (pendingPermission.current) return pendingPermission.current;
    const current = () => session.current === activeSession && generation.current === activeGeneration;

    const operation = (async () => {
      try {
        // Request permission for iOS 13+
        const orientationApi = DeviceOrientationEvent as PermissionOrientationConstructor;
        if (typeof orientationApi.requestPermission === 'function') {
          const permission = await orientationApi.requestPermission();
          if (!current()) return false;
          const granted = permission === 'granted';

          setState(prev => ({ ...prev, isPermissionGranted: granted }));
          return granted;
        } else {
          // Android and older iOS versions
          setState(prev => ({ ...prev, isPermissionGranted: true }));
          return true;
        }
      } catch {
        if (current()) console.error('Unable to request device orientation permission');
        return false;
      }
    })();
    pendingPermission.current = operation;
    void operation.then(() => { if (pendingPermission.current === operation) pendingPermission.current = null; });
    return operation;
  }, [state.isSupported]);

  const startListening = useCallback(async () => {
    const activeSession = session.current;
    const activeGeneration = generation.current;
    if (!state.isSupported || !activeSession) return false;

    const hasPermission = await requestPermission();
    if (!hasPermission || session.current !== activeSession || generation.current !== activeGeneration) return false;

    window.addEventListener('deviceorientation', handleOrientationChange);
    window.addEventListener('resize', handleScreenOrientationChange);

    return true;
  }, [state.isSupported, requestPermission, handleOrientationChange, handleScreenOrientationChange]);

  const stopListening = useCallback(() => {
    generation.current += 1;
    pendingPermission.current = null;
    window.removeEventListener('deviceorientation', handleOrientationChange);
    window.removeEventListener('resize', handleScreenOrientationChange);
  }, [handleOrientationChange, handleScreenOrientationChange]);

  useLayoutEffect(() => {
    session.current = {};
    // Listen for screen orientation changes
    window.addEventListener('resize', handleScreenOrientationChange);

    return () => {
      session.current = null;
      stopListening();
    };
  }, [handleScreenOrientationChange, stopListening]);

  return {
    ...state,
    requestPermission,
    startListening,
    stopListening
  };
}