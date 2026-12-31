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
const RELOADED = 'alprax:page_reloaded_at';

/** After an update the old files are gone: load the new app once instead of showing an error. */
export function reloadOnce(error: unknown): Promise<never> {
  try {
    const last = Number(sessionStorage.getItem(RELOADED));
    if (navigator.onLine && Date.now() - last > 60_000) {
      sessionStorage.setItem(RELOADED, String(Date.now()));
      // The browser may have kept a wrong answer from the middle of an update, so fetch the file anew first.
      const file = /https?:\/\/\S+\.js/.exec(error instanceof Error ? error.message : '')?.[0];
      const fresh = file?.startsWith(`${window.location.origin}/`) ? fetch(file, { cache: 'reload', signal: AbortSignal.timeout(5000) }).then(answer => answer.blob()) : Promise.resolve();
      void fresh.catch(() => { /* The page is loaded again either way. */ }).then(() => window.location.reload());
      return new Promise(() => {});
    }
  } catch { /* Without storage a reload could repeat for ever. */ }
  return Promise.reject(error);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the same bound as React.lazy
export const page = <T extends ComponentType<any>>(load: () => Promise<{ default: T }>) => lazy(() => load().catch(reloadOnce));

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
