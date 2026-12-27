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

/** Email links carry a sign-in that is read only when the app starts. */
const carriesSignIn = (path: string) => /[#?&](access_token|code|token_hash|error_code)=/.test(path);

export function openLink(link: string): void {
  const path = pathFromLink(link);
  if (!path) return;
  if (carriesSignIn(path)) {
    window.location.replace(path);
    // A change after the # alone doesn't load the page again.
    if (new URL(path, window.location.origin).pathname === window.location.pathname) window.location.reload();
    return;
  }
  window.history.pushState(null, '', path);
  window.dispatchEvent(new PopStateEvent('popstate', { state: null }));
}

/** Opens a page of someone else over the app. `onClose` runs when the person is back. */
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
