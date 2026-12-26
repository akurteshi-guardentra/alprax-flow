import { absoluteAppUrl } from './app-base';

/** A link that opens "Send money" with this person's email or @username filled in. It sits after the #, so it never reaches server logs. */
export const payLink = (handle: string) => absoluteAppUrl(`/send-money#to=${encodeURIComponent(handle)}`);

export function payLinkHandle(hash: string): string {
  return new URLSearchParams(hash.replace(/^#/, '')).get('to')?.slice(0, 255) ?? '';
}
