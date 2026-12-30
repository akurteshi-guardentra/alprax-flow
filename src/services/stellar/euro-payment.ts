import { Account, Keypair, Networks, Operation, StrKey, Transaction, TransactionBuilder } from '@stellar/stellar-sdk';
import { assetFromName, euroName, hex, toUnits } from './euro';

export type EuroPayment = { source: string; destination: string; amount: string };
/** Alprax pays the real fee. This is the least a transaction may name itself. */
const OWN_FEE = '100';
/** How long a payment can still go through. */
export const PAYMENT_SECONDS = 300;

export function buildEuroPayment(payment: EuroPayment & { issuer: string; sequence: string; nowSeconds: number }): Transaction {
  return new TransactionBuilder(new Account(payment.source, payment.sequence), { fee: OWN_FEE, networkPassphrase: Networks.TESTNET,
    timebounds: { minTime: 0, maxTime: payment.nowSeconds + PAYMENT_SECONDS } })
    .addOperation(Operation.payment({ destination: payment.destination, asset: assetFromName(euroName(payment.issuer)), amount: payment.amount }))
    .build();
}

/** Accepts only one plain euro payment, exactly as reviewed and signed by its sender.
 * Money goes to Alprax's own account only for a bill, and only a bill's money goes there. */
export function readEuroPayment(envelope: string, reviewed: EuroPayment, issuer: string, nowSeconds: number, forBill = false) {
  const invalid = () => new Error('Invalid payment');
  if (envelope.length > 4096 || !StrKey.isValidEd25519PublicKey(reviewed.source) || !StrKey.isValidEd25519PublicKey(reviewed.destination)
    || reviewed.source === reviewed.destination || (reviewed.destination === issuer) !== forBill || reviewed.source === issuer) throw invalid();
  const units = toUnits(reviewed.amount);
  const tx = TransactionBuilder.fromXDR(envelope, Networks.TESTNET);
  if (units <= 0n || !(tx instanceof Transaction) || tx.signatures.length !== 1 || !tx.timeBounds) throw invalid();
  const maxTime = Number(tx.timeBounds.maxTime);
  // A clock may be a little ahead of the server's.
  if (maxTime <= nowSeconds || maxTime > nowSeconds + PAYMENT_SECONDS + 60) throw invalid();
  const expected = buildEuroPayment({ ...reviewed, issuer, sequence: String(BigInt(tx.sequence) - 1n), nowSeconds: maxTime - PAYMENT_SECONDS });
  const hash = hex(tx.hash());
  if (hex(expected.hash()) !== hash || !Keypair.fromPublicKey(reviewed.source).verify(tx.hash(), tx.signatures[0].signature)) throw invalid();
  return { tx, hash, units: units.toString(), fee: OWN_FEE, sequence: tx.sequence, maxTime: String(maxTime) };
}
