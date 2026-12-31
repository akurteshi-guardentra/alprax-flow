import { isNativeApp, siteOrigin } from './platform';
import { openLink } from './links';
import { appNotices } from '@/lib/phone-notices';
import { clearSavedFiles } from '@/lib/save-file';

const TOP_PAGES = ['/', '/welcome', '/dashboard', '/login'];

/** What Android's back button does here: the same as the screen's own way back. */
export function goBack(canGoBack: boolean, leave: () => void): void {
  if (document.querySelector('[role="dialog"], [role="alertdialog"]')) {
    document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    return;
  }
  const back = document.querySelector<HTMLButtonElement>('.ax-locked') ? null : document.querySelector<HTMLButtonElement>('.ax-back');
  if (back) { back.click(); return; }
  // While money is being sent there is no way back on the screen, so the app only steps aside.
  const stay = !canGoBack || !!document.querySelector('.ax-locked') || TOP_PAGES.includes(window.location.pathname) || window.location.pathname === '/send-money';
  if (stay) leave(); else window.history.back();
}

/** Connects the page to the phone. Does nothing on the web. */
export async function startNativeApp(): Promise<void> {
  if (!isNativeApp()) return;
  const [{ App }, { SplashScreen }] = await Promise.all([import('@capacitor/app'), import('@capacitor/splash-screen')]);
  await Promise.all([
    App.addListener('backButton', ({ canGoBack }) => goBack(canGoBack, () => void App.minimizeApp())),
    // Also brings the link that started the app.
    App.addListener('appUrlOpen', ({ url }) => openLink(url)),
  ]);
  if (appNotices()) {
    const { PushNotifications } = await import('@capacitor/push-notifications');
    // A tap on a notice, also the one that started the app.
    await PushNotifications.addListener('pushNotificationActionPerformed', ({ notification }) => openLink(`${siteOrigin()}/${notification.data?.url ?? ''}`));
  }
  await SplashScreen.hide();
  await clearSavedFiles();
}
