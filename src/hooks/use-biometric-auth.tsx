import { useState, useEffect } from 'react';

interface BiometricAuthState {
  isBiometricAvailable: boolean;
  isRegistered: boolean;
  isSupported: boolean;
  loading: boolean;
  error: string | null;
}

interface BiometricAuthResult {
  success: boolean;
  message?: string;
  error?: Error;
}

export const useBiometricAuth = () => {
  const [state, setState] = useState<BiometricAuthState>({
    isBiometricAvailable: false,
    isRegistered: false,
    isSupported: false,
    loading: true,
    error: null,
  });

  useEffect(() => {
    let active = true;
    const initialize = async () => {
      let supported = false;
      let error: string | null = 'Biometric authentication is not supported on this device';
      try {
        const credential = typeof window === 'undefined' ? undefined : window.PublicKeyCredential;
        if (credential && typeof credential.isUserVerifyingPlatformAuthenticatorAvailable === 'function') {
          supported = (await credential.isUserVerifyingPlatformAuthenticatorAvailable()) === true;
          if (supported) error = null;
        }
      } catch {
        if (!active) return;
        console.error('Unable to check biometric support');
        error = 'Unable to check biometric support';
      }
      if (!active) return;
      setState({ isBiometricAvailable: supported, isRegistered: false, isSupported: supported, loading: false, error });
    };
    void initialize();
    return () => { active = false; };
  }, []);

  // Capability detection does not implement credential management or verification.
  const register = async (): Promise<BiometricAuthResult> => ({
    success: false,
    message: 'Biometric registration requires backend setup',
  });
  const authenticate = async (): Promise<BiometricAuthResult> => ({
    success: false,
    message: 'Biometric authentication requires backend setup',
  });
  const deregister = async (): Promise<BiometricAuthResult> => ({
    success: false,
    message: 'Removing biometric credentials requires backend setup',
  });

  return { ...state, register, authenticate, deregister };
};
