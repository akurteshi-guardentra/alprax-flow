import { Networks } from '@stellar/stellar-sdk';

/** Which ledger and which euros. Tests use Stellar's test network and euros of their own. */
export type Network = { passphrase: string; horizon: string; code: string; issuer: string };

/** Real money: Stellar's public network and EURC, issued by Circle.
 * https://developers.circle.com/stablecoins/eurc-contract-addresses */
export const REAL: Network = Object.freeze({
  passphrase: Networks.PUBLIC,
  horizon: 'https://horizon.stellar.org',
  code: 'EURC',
  issuer: 'GDHU6WRG4IEQXM5NZ4BMPKOXHW76MZM4Y2IEMFDVXBSDP6SJY4ITNPP2',
});
