import { Networks, StrKey, Transaction, TransactionBuilder } from '@stellar/stellar-sdk';

type Review = { source: string; destination: string; amount: string; maxFeeStroops: string };

/** Pure candidate boundary. The caller must authenticate ownership and supply
 * trusted time/review context. This function does not authorize or persist a send.
 */
export function deriveTestnetReservation(envelope: string, review: Review, nowSeconds: number) {
  const invalid = () => new Error('Invalid testnet reservation intent');
  try {
    if (typeof envelope !== 'string' || envelope.length === 0 || envelope.length > 16384
      || !Number.isSafeInteger(nowSeconds) || nowSeconds < 0
      || !StrKey.isValidEd25519PublicKey(review.source) || !StrKey.isValidEd25519PublicKey(review.destination)
      || typeof review.maxFeeStroops !== 'string' || !/^[1-9]\d{0,9}$/.test(review.maxFeeStroops)
      || BigInt(review.maxFeeStroops) > 4294967295n) throw invalid();
    const stroops = (amount: string) => {
      if (typeof amount !== 'string' || amount.length > 20 || !/^(0|[1-9]\d*)(\.\d{1,7})?$/.test(amount)) throw invalid();
      const [whole, fraction = ''] = amount.split('.');
      const value = BigInt(whole) * 10000000n + BigInt(fraction.padEnd(7, '0'));
      if (value <= 0n || value > 9223372036854775807n) throw invalid();
      return value;
    };
    // Unsigned envelopes do not encode a network. Always derive the TESTNET hash.
    const tx = TransactionBuilder.fromXDR(envelope, Networks.TESTNET);
    if (!(tx instanceof Transaction) || tx.signatures.length !== 0 || tx.source !== review.source
      || tx.operations.length !== 1 || tx.memo.type !== 'none'
      || !tx.timeBounds || tx.timeBounds.minTime !== '0'
      || BigInt(tx.timeBounds.maxTime) <= BigInt(nowSeconds)
      || BigInt(tx.timeBounds.maxTime) > BigInt(nowSeconds) + 300n
      || BigInt(tx.sequence) <= 0n || BigInt(tx.sequence) > 9223372036854775807n
      || BigInt(tx.fee) <= 0n || BigInt(tx.fee) > BigInt(review.maxFeeStroops)) throw invalid();
    const op = tx.operations[0];
    if (op.type !== 'payment' || !op.asset.isNative() || op.source !== undefined
      || op.destination !== review.destination || stroops(op.amount) !== stroops(review.amount)) throw invalid();
    return Object.freeze({ network: Networks.TESTNET, source: tx.source, destination: op.destination,
      hash: Array.from(tx.hash(), byte => byte.toString(16).padStart(2, '0')).join(''), amountStroops: stroops(op.amount).toString(),
      maxFeeStroops: review.maxFeeStroops, sourceSequence: tx.sequence, maxTime: tx.timeBounds.maxTime });
  } catch { throw invalid(); } // No raw envelope/parser details in errors.
}
