import { toCents } from './amount';
import { absoluteAppUrl } from './app-base';

/**
 * A link that opens "Send money" with this person's email or @username filled in, and an amount in euros if they ask for one.
 * It sits after the #, so it never reaches server logs.
 */
export const payLink = (handle: string, euros = '') =>
  absoluteAppUrl(`/send-money#to=${encodeURIComponent(handle)}${toCents(euros) > 0 ? `&eur=${euros}` : ''}`);

const read = (hash: string, name: string) => new URLSearchParams(hash.replace(/^#/, '')).get(name) ?? '';

export const payLinkHandle = (hash: string) => read(hash, 'to').slice(0, 255);

/** The euros asked for, or '' when there is no usable amount. The sender still sees it and can change it. */
export function payLinkEuros(hash: string): string {
  const euros = read(hash, 'eur');
  return toCents(euros) > 0 ? euros : '';
}

const KEPT = 'alprax:pay-link';

/** Someone who opens a link signed out has to sign in first. Kept in this tab only, so it stays out of the address. */
export function keepPayLink(path: string, hash: string): void {
  if (path !== '/send-money' || !payLinkHandle(hash)) return;
  try { sessionStorage.setItem(KEPT, hash); } catch { /* They can open the link again. */ }
}
export function keptPayLink(): string {
  try { return sessionStorage.getItem(KEPT) ?? ''; } catch { return ''; }
}
export function forgetPayLink(): void {
  try { sessionStorage.removeItem(KEPT); } catch { /* Nothing was kept. */ }
}
