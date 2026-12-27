import { useSyncExternalStore } from 'react';
import { isNativeApp } from './platform';
import { t } from '@/lib/language';

const plugin = () => import('@capgo/capacitor-native-biometric');
const OFF = 'alprax:app_lock_off';

const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
/** The lock is on unless the person turned it off on this phone. */
const isOn = () => { try { return isNativeApp() && localStorage.getItem(OFF) === null; } catch { return isNativeApp(); } };
export const useAppLockOn = () => useSyncExternalStore(subscribe, isOn);

/** Fingerprint, face, or the phone's own code. Phones without any screen lock can't ask. */
async function canAsk(): Promise<boolean> {
  const { NativeBiometric } = await plugin();
  const { isAvailable, deviceIsSecure } = await NativeBiometric.isAvailable({ useFallback: true });
  return isAvailable || deviceIsSecure;
}

async function ask(reason: string): Promise<boolean> {
  const { NativeBiometric, BiometryType } = await plugin();
  try {
    await NativeBiometric.verifyIdentity({
      title: 'Alprax', subtitle: reason, reason, useFallback: true, maxAttempts: 5,
      allowedBiometryTypes: [BiometryType.MULTIPLE, BiometryType.DEVICE_CREDENTIAL],
    });
    return true;
  } catch {
    return false;
  }
}

/**
 * Asks the phone's owner to confirm, for example before a payment. True at once on the web, when the lock
 * is off, and on a phone without a screen lock. False when they cancel or the phone doesn't know them.
 */
export async function confirmOnDevice(reason: string): Promise<boolean> {
  if (!isOn()) return true;
  try {
    return await canAsk() ? await ask(reason) : true;
  } catch {
    return false;
  }
}

export type LockChange = 'changed' | 'cancelled' | 'no-screen-lock';

/** Both ways need the owner, so nobody else can switch the lock off on an open phone. */
export async function setAppLock(on: boolean): Promise<LockChange> {
  if (!await canAsk()) return 'no-screen-lock';
  if (!await ask(on ? t('Turn on the app lock') : t('Turn off the app lock'))) return 'cancelled';
  if (on) localStorage.removeItem(OFF); else localStorage.setItem(OFF, '1');
  listeners.forEach(listener => listener());
  return 'changed';
}
