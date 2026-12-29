import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { t } from '@/lib/language';
import { confirmOnDevice, useAppLockOn } from '@/lib/native/app-lock';
import { isNativeApp } from '@/lib/native/platform';
import { mustStartAgain, startAgain } from '@/lib/native/start-again';
import { Actions, AppButton, Screen, TextLink } from './ui';

/** Kept while the app runs, so a page that loads again doesn't ask again. */
const OPENED = 'alprax:opened';
/** A quick look at another app doesn't lock. */
const AWAY = 60_000;

/** In the phone apps, asks for the owner's fingerprint, face or code before showing anything private. */
export function AppLock({ children }: { children: ReactNode }) {
  return isNativeApp() ? <Lock>{children}</Lock> : <>{children}</>;
}

function Lock({ children }: { children: ReactNode }) {
  const { user, loading, signOut } = useAuth();
  const on = useAppLockOn();
  const [locked, setLocked] = useState(() => sessionStorage.getItem(OPENED) === null);
  const [asking, setAsking] = useState(false);
  const [opened, setOpened] = useState(false);
  const busy = useRef(false);
  const away = useRef<number | null>(null);
  /** Nothing has been opened since the app started, so loading the page again can't interrupt anything. */
  const fresh = useRef(locked);
  const shown = locked && on && !loading && !!user;

  const open = useCallback(() => { sessionStorage.setItem(OPENED, '1'); fresh.current = false; setLocked(false); }, []);
  const unlock = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    setAsking(true);
    try {
      if (!await confirmOnDevice(t('Unlock Alprax'))) return;
      if (fresh.current && mustStartAgain()) { sessionStorage.setItem(OPENED, '1'); await startAgain(); }
      else { open(); setOpened(true); }
    } finally {
      busy.current = false;
      setAsking(false);
    }
  }, [open]);

  // Whoever signs in with a password just now has shown who they are.
  useEffect(() => { if (!loading && !user) open(); }, [loading, user, open]);

  useEffect(() => {
    const change = () => {
      if (document.hidden) { away.current = Date.now(); return; }
      const left = away.current;
      away.current = null;
      if (left !== null && Date.now() - left > AWAY) { sessionStorage.removeItem(OPENED); setLocked(true); setOpened(false); }
    };
    document.addEventListener('visibilitychange', change);
    return () => document.removeEventListener('visibilitychange', change);
  }, []);

  useEffect(() => { if (shown) void unlock(); }, [shown, unlock]);

  // Screen readers can miss the new page behind the phone's own window, and read an empty one until something on it
  // changes. So it speaks up once that window is gone, clears the words, and does so again after each return.
  const [said, setSaid] = useState(false);
  useEffect(() => {
    if (shown || !opened) { setSaid(false); return; }
    let timers: number[] = [];
    const say = () => {
      timers.forEach(timer => window.clearTimeout(timer));
      setSaid(false);
      timers = [window.setTimeout(() => setSaid(true), 700), window.setTimeout(() => setSaid(false), 4000)];
    };
    const back = () => { if (!document.hidden) say(); };
    if (document.hasFocus()) say(); else window.addEventListener('focus', say, { once: true });
    document.addEventListener('visibilitychange', back);
    return () => {
      timers.forEach(timer => window.clearTimeout(timer));
      window.removeEventListener('focus', say);
      document.removeEventListener('visibilitychange', back);
    };
  }, [shown, opened]);

  // The screens stay as they are underneath, so a payment that is on its way isn't interrupted.
  return <>
    <div className="contents" {...(shown ? { inert: '' } : {})}>{children}</div>
    <p role="status" className="sr-only">{said && t('Alprax is unlocked')}</p>
    {shown && (
      <div className="ax-locked">
        <Screen title={t('Alprax is locked')} sub={t('Unlock it to see your money.')}>
          <Actions>
            <AppButton disabled={asking} onClick={() => void unlock()}>{t('Unlock')}</AppButton>
            <TextLink disabled={asking} onClick={() => void signOut()}>{t('Sign out')}</TextLink>
          </Actions>
        </Screen>
      </div>
    )}
  </>;
}
