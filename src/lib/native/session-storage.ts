import type { SupportedStorage } from '@supabase/supabase-js';

// The import is awaited, never the plugin itself: a plugin answers to every name, also to "then".
const plugin = () => import('@capgo/capacitor-native-biometric');
/**
 * The iPhone keeps its Keychain when an app is deleted. So what is saved counts only once this install has cleared or
 * written it, and that is remembered for each key: the sign-in isn't the first thing that is read.
 */
const OURS = 'alprax:installed:';

/** Keeps the sign-in in the iPhone's Keychain or the Android Keystore instead of the page's own storage. */
export function createSecureSessionStorage(marks: Storage = window.localStorage): SupportedStorage {
  // One at a time, so a late write can't bring back a session that was just removed.
  let last: Promise<unknown> = Promise.resolve();
  const inTurn = <T>(work: () => Promise<T>): Promise<T> => {
    const mine = last.then(work, work);
    last = mine.catch(() => undefined);
    return mine;
  };
  const remove = async (key: string) => {
    const { NativeBiometric } = await plugin();
    try {
      await NativeBiometric.deleteData({ key });
    } catch (reason) {
      // Removing what isn't there also fails. Only something that stayed is a problem.
      if ((await NativeBiometric.isDataSaved({ key })).isSaved) throw reason;
    }
  };
  return {
    getItem: key => inTurn(async () => {
      if (!marks.getItem(OURS + key)) {
        await remove(key);
        marks.setItem(OURS + key, '1');
      }
      const { NativeBiometric } = await plugin();
      // Nothing saved, or it can't be read any more: the person signs in again.
      return NativeBiometric.getData({ key }).then(({ value }) => value, () => null);
    }),
    setItem: (key, value) => inTurn(async () => {
      const { NativeBiometric } = await plugin();
      await NativeBiometric.setData({ key, value });
      marks.setItem(OURS + key, '1');
    }),
    removeItem: key => inTurn(() => remove(key)),
  };
}
