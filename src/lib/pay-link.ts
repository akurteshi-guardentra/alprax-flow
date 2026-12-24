import { absoluteAppUrl } from './app-base';

/** A link that opens "Send money" with this person's email filled in. It sits after the #, so it never reaches server logs. */
export const payLink = (email: string) => absoluteAppUrl(`/send-money#to=${encodeURIComponent(email)}`);

export function payLinkEmail(hash: string): string {
  return new URLSearchParams(hash.replace(/^#/, '')).get('to')?.slice(0, 255) ?? '';
}
