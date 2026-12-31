import { Capacitor } from '@capacitor/core';
import { supabase } from '@/integrations/supabase/client';
import { currentLanguage, t } from '@/lib/language';
import { isNativeApp } from '@/lib/native/platform';
import { registerAppWorker } from '@/lib/pwa-registration';

/**
 * Notices on this device while Alprax is closed. They hang on the sign-in, so signing out ends them.
 * null: not possible here. install: an iPhone allows it only once Alprax is on the Home Screen.
 */
export type PhoneNotices = 'on' | 'off' | 'blocked' | 'install' | null;
interface Address { p_channel: 'web' | 'android' | 'iphone'; p_address: string; p_key: string | null; p_secret: string | null }

async function save(address: Address, knownOnly = false): Promise<boolean> {
  const { data, error } = await supabase.rpc('set_phone_notices', { ...address, p_language: currentLanguage(), p_known_only: knownOnly });
  if (error) throw new Error('Phone notices unavailable');
  return data === true;
}

// Browsers -------------------------------------------------------------------

const inBrowser = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const onIphoneSite = () => /iPhone|iPad/.test(navigator.userAgent) && !window.matchMedia('(display-mode: standalone)').matches;
const subscription = async () => (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription() ?? null;

/** Our server's key. Asked for when the screen opens, so that a tap on the switch can lead straight to the browser's question. */
let serverKey: string | null = null;
async function loadServerKey(): Promise<string | null> {
  if (serverKey) return serverKey;
  const { data, error } = await supabase.functions.invoke('phone-notices/key', { body: {} });
  return serverKey = !error && typeof data?.key === 'string' ? data.key : null;
}

function addressOf(found: PushSubscription): Address {
  const { endpoint, keys } = found.toJSON();
  if (!endpoint || !keys?.p256dh || !keys.auth) throw new Error('Unusable subscription');
  const plain = (text: string) => text.replace(/=+$/, '');
  return { p_channel: 'web', p_address: endpoint, p_key: plain(keys.p256dh), p_secret: plain(keys.auth) };
}

async function subscribe(): Promise<PushSubscription> {
  const key = await loadServerKey();
  if (!key) throw new Error('Phone notices unavailable');
  await registerAppWorker(navigator.serviceWorker);
  const { pushManager } = await navigator.serviceWorker.ready;
  // One made with an earlier key of ours can't be used any more.
  await (await pushManager.getSubscription())?.unsubscribe();
  return pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
}

// The phone apps -------------------------------------------------------------

/** Needs an app that was built with Google's or Apple's part, see docs/MOBILE.md. Android crashes without it. */
export function appNotices(): 'android' | 'iphone' | null {
  const platform = isNativeApp() && (Capacitor.getPlatform() === 'ios' ? 'iphone' : 'android');
  return platform && (import.meta.env.VITE_PHONE_NOTICES ?? '').split(',').includes(platform) ? platform : null;
}
/** Set while it is on in a phone app, so that one where it is off never asks Google or Apple for an address. */
const ON = 'alprax:phone-notices';
const plugin = async () => (await import('@capacitor/push-notifications')).PushNotifications;

async function appAddress(channel: 'android' | 'iphone'): Promise<Address> {
  const push = await plugin();
  // The name shows in Android's settings.
  if (channel === 'android') await push.createChannel({ id: 'notices', name: t('Notifications'), importance: 4 });
  let done = () => {};
  try {
    const token = await new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('No answer')), 15_000);
      const listeners = [push.addListener('registration', ({ value }) => resolve(value)), push.addListener('registrationError', () => reject(new Error('Refused')))];
      done = () => { clearTimeout(timer); for (const listener of listeners) void listener.then(one => one.remove()); };
      Promise.all(listeners).then(() => push.register()).catch(reject);
    });
    return { p_channel: channel, p_address: channel === 'iphone' ? token.toLowerCase() : token, p_key: null, p_secret: null };
  } finally { done(); }
}

// ----------------------------------------------------------------------------

/** Keeps a changed address or language up to date. False where it isn't on for this sign-in. */
export async function renewPhoneNotices(): Promise<boolean> {
  const channel = appNotices();
  if (channel) return localStorage.getItem(ON) !== null && (await (await plugin()).checkPermissions()).receive === 'granted' && save(await appAddress(channel), true);
  if (isNativeApp() || !inBrowser() || Notification.permission !== 'granted') return false;
  const found = await subscription();
  return !!found && save(addressOf(found), true);
}

export async function phoneNotices(): Promise<PhoneNotices> {
  const channel = appNotices();
  if (channel) {
    if ((await (await plugin()).checkPermissions()).receive === 'denied') return 'blocked';
  } else {
    if (isNativeApp()) return null;
    if (!inBrowser()) return onIphoneSite() ? 'install' : null;
    if (!await loadServerKey()) return null;
    if (Notification.permission === 'denied') return 'blocked';
  }
  return await renewPhoneNotices() ? 'on' : 'off';
}

/** Call it straight from a tap: browsers ask only then. Throws when it couldn't be saved. */
export async function startPhoneNotices(): Promise<PhoneNotices> {
  const channel = appNotices();
  if (channel) {
    const { receive } = await (await plugin()).requestPermissions();
    if (receive !== 'granted') return receive === 'denied' ? 'blocked' : 'off';
    await save(await appAddress(channel));
    localStorage.setItem(ON, '1');
    return 'on';
  }
  const answer = await Notification.requestPermission();
  if (answer !== 'granted') return answer === 'denied' ? 'blocked' : 'off';
  await save(addressOf(await subscribe()));
  return 'on';
}

export async function stopPhoneNotices(): Promise<PhoneNotices> {
  const { error } = await supabase.rpc('stop_phone_notices');
  if (error) throw new Error('Phone notices unchanged');
  await forgetPhoneNotices();
  return 'off';
}

/** Gives up this device's address. The server forgot it with the sign-in; this also covers a sign-out without a connection. */
export async function forgetPhoneNotices(): Promise<void> {
  try {
    if (appNotices()) {
      if (localStorage.getItem(ON) === null) return;
      localStorage.removeItem(ON);
      await (await plugin()).unregister();
    } else if (!isNativeApp() && inBrowser()) await (await subscription())?.unsubscribe();
  } catch { /* It is only a second lock. */ }
}
