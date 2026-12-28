import { FeeBumpTransaction, Networks, StrKey, Transaction, TransactionBuilder } from '@stellar/stellar-sdk';
import type { deriveTestnetReservation } from './reservation-intent';

type Intent = ReturnType<typeof deriveTestnetReservation>;

/** Pure validation only. Observation MUST come from a trusted server-side TESTNET
 * transport and intent from owned durable storage, never from browser claims.
 * This checks consistency, not ledger provenance, ownership or signing authority.
 */
export function validateDurableLedgerEvidence(intent: Intent & { asset?: string }, observation: unknown) {
  try {
    if (!observation || typeof observation !== 'object' || Array.isArray(observation)) return null;
    const record = observation as Record<string, unknown>;
    const hash = record.hash, ledger = record.ledger_attr, successful = record.successful, envelope = record.envelope_xdr;
    const positive = (value: string, max: bigint) => typeof value === 'string'
      && /^[1-9]\d{0,19}$/.test(value) && BigInt(value) <= max;
    if (intent.network !== Networks.TESTNET || !/^[a-f0-9]{64}$/.test(intent.hash)
      || !StrKey.isValidEd25519PublicKey(intent.source) || !StrKey.isValidEd25519PublicKey(intent.destination)
      || !positive(intent.amountStroops, 9223372036854775807n)
      || !positive(intent.maxFeeStroops, 4294967295n)
      || !positive(intent.sourceSequence, 9223372036854775807n)
      || !positive(intent.maxTime, 18446744073709551615n)
      || hash !== intent.hash || typeof ledger !== 'number' || !Number.isSafeInteger(ledger)
      || ledger <= 0 || ledger > 2147483647 || typeof successful !== 'boolean'
      || typeof envelope !== 'string' || !envelope.length || envelope.length > 16384) return null;
    // Alprax pays the fee of a euro payment, so the ledger shows it inside a second envelope.
    const euroIssuer = /^EUR:(G[A-Z2-7]{55})$/.exec(intent.asset ?? '')?.[1];
    if (!euroIssuer && (intent.asset ?? 'XLM') !== 'XLM') return null;
    const outer = TransactionBuilder.fromXDR(envelope, Networks.TESTNET);
    const tx = euroIssuer && outer instanceof FeeBumpTransaction ? outer.innerTransaction : outer;
    if (!(tx instanceof Transaction) || Array.from(tx.hash(), byte => byte.toString(16).padStart(2, '0')).join('') !== hash
      || tx.source !== intent.source || tx.sequence !== intent.sourceSequence
      || BigInt(tx.fee) <= 0n || BigInt(tx.fee) > BigInt(intent.maxFeeStroops)
      || tx.memo.type !== 'none' || !tx.timeBounds || tx.timeBounds.minTime !== '0'
      || tx.timeBounds.maxTime !== intent.maxTime || tx.operations.length !== 1) return null;
    const op = tx.operations[0];
    if (op.type !== 'payment' || op.source !== undefined
      || op.destination !== intent.destination
      || (euroIssuer ? op.asset.code !== 'EUR' || op.asset.issuer !== euroIssuer : !op.asset.isNative())) return null;
    if (typeof op.amount !== 'string' || op.amount.length > 20
      || !/^(0|[1-9]\d*)(\.\d{1,7})?$/.test(op.amount)) return null;
    const [whole, fraction = ''] = op.amount.split('.');
    const amount = BigInt(whole) * 10000000n + BigInt(fraction.padEnd(7, '0'));
    if (amount.toString() !== intent.amountStroops) return null;
    return Object.freeze({ hash: intent.hash, state: successful ? 'confirmed' as const : 'failed' as const, ledger });
  } catch {
    // Missing/malformed/unsupported observations never release a reservation.
    return null;
  }
}
