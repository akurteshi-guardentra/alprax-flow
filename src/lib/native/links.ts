import { appLocalPath } from '@/lib/app-base';
import { siteOrigin } from './platform';

/** The page inside the app for a link to our own site, or null for anything else. */
export function pathFromLink(link: string, site: string = siteOrigin()): string | null {
  try {
    const url = new URL(link);
    if (url.origin !== new URL(site).origin || url.username || url.password) return null;
    return appLocalPath(url.pathname + url.search + url.hash, '/');
  } catch {
    return null;
  }
}

/**
 * Links from our emails carry a sign-in. Any app on the phone can hand us such a link, also one for somebody else's
 * account, so the app never signs in from a link: these finish on the website, and the person then signs in here.
 */
const carriesSignIn = (path: string) => /[#?&](access_token|refresh_token|code|token|token_hash|error_code)=/.test(path);

export function openLink(link: string): void {
  const path = pathFromLink(link);
  if (!path) return;
  if (carriesSignIn(path)) {
    openOver(new URL(path, siteOrigin()).href, () => {}).catch(() => {});
    return;
  }
  window.history.pushState(null, '', path);
  window.dispatchEvent(new PopStateEvent('popstate', { state: null }));
}

/** Opens a web page over the app. `onClose` runs when the person is back. */
export async function openOver(url: string, onClose: () => void): Promise<void> {
  const { Browser } = await import('@capacitor/browser');
  const closed = await Browser.addListener('browserFinished', () => { void closed.remove(); onClose(); });
  try {
    await Browser.open({ url });
  } catch (reason) {
    void closed.remove();
    throw reason;
  }
}
