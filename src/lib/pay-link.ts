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
