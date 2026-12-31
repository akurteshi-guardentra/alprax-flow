import { lazy, type ComponentType } from 'react';

/**
 * Every page is its own file, so a phone loads only the screen it shows.
 * Welcome and ResetPassword are part of the app itself (see App.tsx).
 */
const files = {
  Login: () => import('./pages/Login'),
  Signup: () => import('./pages/Signup'),
  ForgotPassword: () => import('./pages/ForgotPassword'),
  Dashboard: () => import('./pages/Dashboard'),
  SendMoney: () => import('./pages/SendMoney'),
  History: () => import('./pages/History'),
  Receipt: () => import('./pages/Receipt'),
  ReceiveMoney: () => import('./pages/ReceiveMoney'),
  Settings: () => import('./pages/Settings'),
};
const TRIES = 'alprax:page_tries';
/** The first try is at once, because after an update the old files are simply gone. The others give an update time to finish. */
const WAITS = [0, 1000, 2000, 4000, 8000, 15_000];
let waiting = false;

/** The files this page asked for. A page's own file can be fine while one that it needs is not. */
const askedFor = (error: unknown) => {
  const named = /https?:\/\/\S+\.js/.exec(error instanceof Error ? error.message : '')?.[0];
  const linked = Array.from(document.querySelectorAll<HTMLScriptElement | HTMLLinkElement>('script[src], link[href]'), file => 'src' in file ? file.src : file.href);
  return [...new Set([named ?? '', ...linked])].filter(url => url.startsWith(`${window.location.origin}/`) && url.includes('/assets/'));
};

/** Loads the app again when one of its files is missing, a few times before showing an error. */
export function loadAgain(error: unknown): Promise<never> {
  if (waiting) return new Promise(() => {});
  try {
    let past = JSON.parse(sessionStorage.getItem(TRIES) || 'null') as { since: number; tries: number } | null;
    if (!past || Date.now() - past.since > 120_000) past = { since: Date.now(), tries: 0 };
    if (navigator.onLine && past.tries < WAITS.length) {
      const wait = WAITS[past.tries];
      sessionStorage.setItem(TRIES, JSON.stringify({ ...past, tries: past.tries + 1 }));
      waiting = true;
      setTimeout(() => {
        // The browser may have kept a wrong answer from the middle of an update, so fetch the files anew first.
        const fresh = askedFor(error).map(url => fetch(url, { cache: 'reload', signal: AbortSignal.timeout(5000) }).then(answer => answer.blob()));
        void Promise.allSettled(fresh).then(() => { waiting = false; window.location.reload(); });
      }, wait);
      return new Promise(() => {});
    }
  } catch { /* Without storage this could repeat for ever. */ }
  return Promise.reject(error);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the same bound as React.lazy
export const page = <T extends ComponentType<any>>(load: () => Promise<{ default: T }>) => lazy(() => load().catch(loadAgain));

export const Login = page(files.Login);
export const Signup = page(files.Signup);
export const ForgotPassword = page(files.ForgotPassword);
export const Dashboard = page(files.Dashboard);
export const SendMoney = page(files.SendMoney);
export const History = page(files.History);
export const Receipt = page(files.Receipt);
export const ReceiveMoney = page(files.ReceiveMoney);
export const Settings = page(files.Settings);

const fetchFile = (name: keyof typeof files) => { void files[name]().catch(() => { /* Loaded again when the page opens. */ }); };

/** Start on the first page's file while the sign-in is still being checked. `path` is without the hosting base. */
export function loadFirstPage(path: string, signedIn: boolean) {
  const known: Record<string, keyof typeof files> = {
    '/login': signedIn ? 'Dashboard' : 'Login', '/signup': 'Signup', '/dashboard': 'Dashboard', '/send-money': 'SendMoney',
    '/history': 'History', '/receive-money': 'ReceiveMoney', '/profile': 'Settings',
  };
  if (signedIn && (path === '/' || path === '/welcome')) fetchFile('Dashboard');
  else if (known[path]) fetchFile(known[path]);
}

/** Once the first screen is up, get the others ready so that tapping the menu opens them at once. */
export function loadMainPages(signedIn: boolean): () => void {
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
  if (connection?.saveData) return () => {};
  const timer = setTimeout(() => {
    const names: (keyof typeof files)[] = signedIn ? ['Dashboard', 'SendMoney', 'History', 'Settings', 'Receipt', 'ReceiveMoney'] : ['Login', 'Signup'];
    names.forEach(fetchFile);
  }, 1500);
  return () => clearTimeout(timer);
}
