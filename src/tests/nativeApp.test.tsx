import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const phone = vi.hoisted(() => ({
  native: true, platform: 'ios', saved: new Map<string, string>(), stuck: false, secure: true, passes: true, asked: [] as unknown[],
}));
vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => phone.native, getPlatform: () => phone.platform } }));
const page = vi.hoisted(() => ({ startAgain: vi.fn(async () => {}) }));
vi.mock('@/lib/native/start-again', async real => ({ ...await real<object>(), startAgain: page.startAgain }));
const browser = vi.hoisted(() => ({ open: vi.fn(async () => {}) }));
vi.mock('@capacitor/browser', () => ({ Browser: { ...browser, addListener: async () => ({ remove: async () => {} }) } }));
const files = vi.hoisted(() => ({ write: vi.fn(async (_: { path: string; data: string }) => ({ uri: 'file:///cache/x.json' })), rmdir: vi.fn(async () => {}), share: vi.fn(async (_: unknown) => ({})) }));
vi.mock('@capacitor/filesystem', () => ({ Directory: { Cache: 'CACHE' }, Encoding: { UTF8: 'utf8' }, Filesystem: { writeFile: files.write, rmdir: files.rmdir } }));
vi.mock('@capacitor/share', () => ({ Share: { share: files.share } }));
vi.mock('@capgo/capacitor-native-biometric', () => ({
  BiometryType: { MULTIPLE: 6, DEVICE_CREDENTIAL: 7 },
  NativeBiometric: {
    getData: async ({ key }: { key: string }) => { if (!phone.saved.has(key)) throw new Error('No data found'); return { value: phone.saved.get(key) }; },
    setData: async ({ key, value }: { key: string; value: string }) => { phone.saved.set(key, value); },
    deleteData: async ({ key }: { key: string }) => { if (phone.stuck || !phone.saved.delete(key)) throw new Error('Not deleted'); },
    isDataSaved: async ({ key }: { key: string }) => ({ isSaved: phone.saved.has(key) }),
    isAvailable: async () => ({ isAvailable: phone.secure, deviceIsSecure: phone.secure }),
    verifyIdentity: async (options: unknown) => { phone.asked.push(options); if (!phone.passes) throw new Error('Cancelled'); },
  },
}));
const auth = vi.hoisted(() => ({ user: { id: 'a' } as { id: string } | null, loading: false, signOut: vi.fn() }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => auth }));

import { AppLock } from '@/components/app/AppLock';
import { absoluteAppUrl } from '@/lib/app-base';
import { confirmOnDevice, setAppLock } from '@/lib/native/app-lock';
import { openLink, pathFromLink } from '@/lib/native/links';
import { createSecureSessionStorage } from '@/lib/native/session-storage';
import { goBack } from '@/lib/native/start';
import { clearSavedFiles, saveFile } from '@/lib/save-file';

const site = 'https://site.invalid';
beforeEach(() => {
  Object.assign(phone, { native: true, platform: 'ios', saved: new Map(), stuck: false, secure: true, passes: true, asked: [] });
  Object.assign(auth, { user: { id: 'a' }, loading: false });
  localStorage.clear(); sessionStorage.clear(); page.startAgain.mockClear();
  vi.stubEnv('VITE_SITE_URL', site);
});
afterEach(() => { cleanup(); vi.unstubAllEnvs(); vi.useRealTimers(); document.body.innerHTML = ''; window.history.replaceState(null, '', '/'); });

describe('sign-in storage of the phone apps', () => {
  it('keeps the session out of the page storage and really removes it', async () => {
    const storage = createSecureSessionStorage();
    await storage.setItem('session', 'secret');
    expect(JSON.stringify({ ...localStorage })).not.toContain('secret');
    expect(await storage.getItem('session')).toBe('secret');
    await storage.removeItem('session');
    expect(await storage.getItem('session')).toBeNull();
    await storage.removeItem('session');
  });
  it('does not bring back the session of an earlier install', async () => {
    phone.saved.set('session', 'old');
    const storage = createSecureSessionStorage();
    expect(await storage.getItem('session')).toBeNull();
    await storage.setItem('session', 'new');
    expect(await createSecureSessionStorage().getItem('session')).toBe('new');
  });
  it('forgets it also when something else is read or written first, as Supabase does', async () => {
    phone.saved.set('session', 'old');
    const storage = createSecureSessionStorage();
    expect(await storage.getItem('session-code-verifier')).toBeNull();
    await storage.setItem('session-code-verifier', 'x');
    expect(await storage.getItem('session')).toBeNull();
    expect(phone.saved.has('session')).toBe(false);
  });
  it('says so when a session could not be removed', async () => {
    phone.saved.set('session', 'secret'); phone.stuck = true;
    await expect(createSecureSessionStorage().removeItem('session')).rejects.toThrow('Not deleted');
  });
});

describe('links', () => {
  it('gives others the address of the website, not of the app', () => {
    expect(absoluteAppUrl('/reset-password')).toBe(`${site}/reset-password`);
    phone.native = false;
    expect(absoluteAppUrl('/reset-password')).toBe(`${window.location.origin}/reset-password`);
  });
  it('opens only links to our own site', () => {
    expect(pathFromLink(`${site}/send-money#to=%40ana`)).toBe('/send-money#to=%40ana');
    for (const link of ['https://evil.invalid/send-money', 'http://site.invalid/', `${site}:444/`, 'https://a:b@site.invalid/', `${site}//evil.invalid`, `${site}/%2f%2fevil.invalid`, 'javascript:alert(1)', 'nothing']) {
      expect(pathFromLink(link), link).toBeNull();
    }
  });
});

describe('a link another app hands us', () => {
  it('never signs the app in, and finishes on the website instead', async () => {
    for (const end of ['/reset-password#access_token=x&refresh_token=y&type=recovery', '/dashboard?code=x', '/login?token_hash=x&type=magiclink']) {
      browser.open.mockClear();
      openLink(site + end);
      await waitFor(() => expect(browser.open).toHaveBeenCalledWith({ url: site + end }));
      expect(window.location.pathname + window.location.search + window.location.hash).toBe('/');
    }
    openLink('https://evil.invalid/#access_token=x');
    openLink(`${site}/send-money#to=%40ana`);
    expect(window.location.pathname).toBe('/send-money');
    expect(browser.open).toHaveBeenCalledTimes(1);
  });
  it('is not read for a sign-in by the app, only by the website', async () => {
    const made = vi.fn((..._: unknown[]) => ({ auth: { onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) } }));
    vi.doMock('@supabase/supabase-js', () => ({ createClient: made }));
    for (const native of [true, false]) {
      phone.native = native; made.mockClear(); vi.resetModules();
      await import('@/integrations/supabase/client');
      const options = made.mock.calls[0][2] as { auth?: { detectSessionInUrl?: boolean } };
      expect(options.auth?.detectSessionInUrl).toBe(native ? false : undefined);
    }
    vi.doUnmock('@supabase/supabase-js');
  });
});

describe('confirming on the phone', () => {
  it('asks for a fingerprint, a face or the code', async () => {
    expect(await confirmOnDevice('Send')).toBe(true);
    expect(phone.asked).toEqual([expect.objectContaining({ reason: 'Send', useFallback: true, allowedBiometryTypes: [6, 7] })]);
    phone.passes = false;
    expect(await confirmOnDevice('Send')).toBe(false);
  });
  it('does not ask on the web or without a screen lock', async () => {
    phone.passes = false; phone.secure = false;
    expect(await confirmOnDevice('Send')).toBe(true);
    phone.secure = true; phone.native = false;
    expect(await confirmOnDevice('Send')).toBe(true);
    expect(phone.asked).toEqual([]);
  });
  it('lets only the owner turn the lock off', async () => {
    phone.passes = false;
    expect(await setAppLock(false)).toBe('cancelled');
    expect(await confirmOnDevice('Send')).toBe(false);
    phone.passes = true;
    expect(await setAppLock(false)).toBe('changed');
    phone.passes = false;
    expect(await confirmOnDevice('Send')).toBe(true);
    phone.passes = true;
    expect(await setAppLock(true)).toBe('changed');
    phone.secure = false;
    expect(await setAppLock(false)).toBe('no-screen-lock');
  });
});

describe('app lock', () => {
  const app = () => render(<AppLock><p>My money</p></AppLock>);
  const locked = () => screen.queryByRole('heading', { name: 'Alprax is locked' });
  it('covers the app until the owner unlocks it', async () => {
    phone.passes = false;
    app();
    expect(locked()).toBeTruthy();
    expect(screen.getByText('My money').closest('[inert]')).toBeTruthy();
    await waitFor(() => expect((screen.getByRole('button', { name: 'Unlock' }) as HTMLButtonElement).disabled).toBe(false));
    phone.passes = true;
    fireEvent.click(screen.getByRole('button', { name: 'Unlock' }));
    await waitFor(() => expect(locked()).toBeNull());
    expect(screen.getByText('My money').closest('[inert]')).toBeNull();
    cleanup(); phone.passes = false; app(); // The page loads again while the app keeps running.
    expect(locked()).toBeNull();
  });
  it('tells screen readers once the page is back in front', async () => {
    const focus = vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    app();
    await waitFor(() => expect(locked()).toBeNull());
    await new Promise(done => setTimeout(done, 900));
    expect(screen.getByRole('status').textContent).toBe('');
    window.dispatchEvent(new Event('focus'));
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('Alprax is unlocked'), { timeout: 2000 });
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe(''), { timeout: 4500 });
    document.dispatchEvent(new Event('visibilitychange')); // Back from another app.
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('Alprax is unlocked'), { timeout: 2000 });
    focus.mockRestore();
  }, 12_000);
  it('locks again after a minute away, not after a quick look elsewhere', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    app();
    await waitFor(() => expect(locked()).toBeNull());
    phone.passes = false;
    const visit = (away: number) => {
      const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
      fireEvent(document, new Event('visibilitychange'));
      vi.setSystemTime(Date.now() + away);
      hidden.mockReturnValue(false);
      fireEvent(document, new Event('visibilitychange'));
      hidden.mockRestore();
    };
    visit(30_000); expect(locked()).toBeNull();
    visit(90_000); expect(locked()).toBeTruthy();
    await waitFor(() => expect((screen.getByRole('button', { name: 'Unlock' }) as HTMLButtonElement).disabled).toBe(false));
  });
  it('starts the page again on Android after the first unlock, never later', async () => {
    phone.platform = 'android';
    app();
    await waitFor(() => expect(page.startAgain).toHaveBeenCalledTimes(1));
    expect(locked()).toBeTruthy();
    // The page that starts now is open at once, and keeps what is on it after the next lock.
    cleanup(); app();
    expect(locked()).toBeNull();
    const hidden = vi.spyOn(document, 'hidden', 'get'), now = vi.spyOn(Date, 'now');
    const start = Date.now();
    hidden.mockReturnValue(true); now.mockReturnValue(start); fireEvent(document, new Event('visibilitychange'));
    hidden.mockReturnValue(false); now.mockReturnValue(start + 90_000); fireEvent(document, new Event('visibilitychange'));
    hidden.mockRestore(); now.mockRestore();
    await waitFor(() => expect(phone.asked).toHaveLength(2));
    await waitFor(() => expect(locked()).toBeNull());
    expect(page.startAgain).toHaveBeenCalledTimes(1);
  });
  it('stays out of the way on the web and for people who are signed out', () => {
    phone.native = false; app(); expect(locked()).toBeNull(); cleanup();
    phone.native = true; auth.user = null; app(); expect(locked()).toBeNull();
  });
});

describe('back button of Android', () => {
  it('uses the way back on the screen first', () => {
    const leave = vi.fn(), click = vi.fn();
    document.body.innerHTML = '<button class="ax-back"></button>';
    document.querySelector('button')!.addEventListener('click', click);
    goBack(true, leave);
    expect(click).toHaveBeenCalledOnce(); expect(leave).not.toHaveBeenCalled();
  });
  it('never leaves a payment that is being sent, and never passes the lock', () => {
    const leave = vi.fn(), back = vi.spyOn(window.history, 'back').mockImplementation(() => {});
    window.history.replaceState(null, '', '/send-money'); goBack(true, leave);
    window.history.replaceState(null, '', '/history');
    document.body.innerHTML = '<div class="ax-locked"></div><button class="ax-back"></button>'; goBack(true, leave);
    expect(leave).toHaveBeenCalledTimes(2); expect(back).not.toHaveBeenCalled();
    document.body.innerHTML = ''; goBack(true, leave);
    expect(back).toHaveBeenCalledOnce();
    back.mockRestore();
  });
});

describe('saving a file in the phone apps', () => {
  it('hands the file to the share sheet, and closing that is no failure', async () => {
    files.share.mockRejectedValueOnce(new Error('Share canceled'));
    await saveFile('my.json', '{"a":1}');
    expect(files.write).toHaveBeenCalledWith(expect.objectContaining({ data: '{"a":1}', directory: 'CACHE' }));
    expect(files.share).toHaveBeenCalledWith({ files: ['file:///cache/x.json'] });
  });

  it('says when it could not be shared', async () => {
    files.share.mockRejectedValueOnce(new Error('No app can open this'));
    await expect(saveFile('my.json', '{}')).rejects.toThrow('No app');
  });

  it('removes earlier copies, also when there are none', async () => {
    files.rmdir.mockRejectedValueOnce(new Error('Folder does not exist'));
    await expect(clearSavedFiles()).resolves.toBeUndefined();
    expect(files.rmdir).toHaveBeenCalledWith({ path: 'to-share', directory: 'CACHE', recursive: true });
  });
});
