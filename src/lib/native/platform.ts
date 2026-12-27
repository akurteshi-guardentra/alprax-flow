import { Capacitor } from '@capacitor/core';

/** True in the iPhone and Android apps, false on the web and in the installed web app. */
export const isNativeApp = () => Capacitor.isNativePlatform();

/** Where links that leave this device must point. Inside the apps the page's own address means nothing to others. */
export function siteOrigin(): string {
  if (!isNativeApp()) return window.location.origin;
  const site = import.meta.env.VITE_SITE_URL;
  if (!site) throw new Error('Missing VITE_SITE_URL');
  return site;
}
