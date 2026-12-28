/** What an amount field accepts: up to 7 digits and 2 decimals, with a point. */
export const typedAmount = /^\d{1,7}(\.\d{0,2})?$/;

/** What was typed, the way typedAmount wants it. */
export const cleanAmount = (text: string) => text.replace(',', '.').replace(/^0+(?=\d)/, '');

/** Whole cents from what was typed, or 0 while it isn't a usable amount. */
export function toCents(text: string): number {
  if (!typedAmount.test(text)) return 0;
  const [whole, fraction = ''] = text.split('.');
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
}
