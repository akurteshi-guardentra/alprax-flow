import { Asset } from '@stellar/stellar-sdk';

/** Test euros, issued by Alprax on the Stellar test network. */
export const EURO = 'EUR';

/** How an attempt names its currency: 'XLM' or 'EUR:<issuer>'. */
export const euroName = (issuer: string) => `${EURO}:${issuer}`;

export function assetFromName(name: string): Asset {
  if (name === 'XLM') return Asset.native();
  const issuer = /^EUR:(G[A-Z2-7]{55})$/.exec(name)?.[1];
  if (!issuer) throw new Error('Unknown currency');
  return new Asset(EURO, issuer);
}

/** Euros as text, like "12.5", to the ledger's smallest unit, and back. */
export function toUnits(amount: string): bigint {
  if (typeof amount !== 'string' || !/^(0|[1-9]\d{0,11})(\.\d{1,7})?$/.test(amount)) throw new Error('Invalid amount');
  const [whole, fraction = ''] = amount.split('.');
  return BigInt(whole) * 10_000_000n + BigInt(fraction.padEnd(7, '0'));
}
export const fromUnits = (units: bigint): string =>
  `${units / 10_000_000n}.${String(units % 10_000_000n).padStart(7, '0')}`;

export const hex = (bytes: Uint8Array): string => Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
