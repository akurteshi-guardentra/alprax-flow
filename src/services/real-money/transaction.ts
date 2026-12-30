import { Account, Asset, Memo, Operation, Transaction, TransactionBuilder } from '@stellar/stellar-sdk';
import type { Network } from './network';

export type Kind = 'open' | 'buy' | 'pay' | 'back' | 'finish';
/** What a transaction does. The browser and the server each fill this in on their own. */
export type Plan = {
  kind: Kind;
  /** Alprax's real-money account. */ treasury: string;
  /** The person's wallet. */ wallet: string;
  /** Where the money goes, for 'pay' and 'finish'. */ to?: string;
  cents: number;
  /** The most that buying may cost, the least that selling must bring, or what 'finish' sends. */ xlm: string;
  memo?: { type: 'id' | 'text'; value: string };
};

/** How long a transaction can still go through. */
export const VALID_SECONDS = 120;
/** Alprax pays the real fee. This is the least a transaction may name itself. */
const OWN_FEE = '100';

export const euros = (cents: number) => `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, '0')}00000`;
/** XLM as text to the smallest unit, and back. */
export function units(amount: string): bigint {
  const parts = /^(\d{1,12})(?:\.(\d{1,7}))?$/.exec(amount);
  if (!parts) throw new Error('Invalid amount');
  return BigInt(parts[1]) * 10_000_000n + BigInt((parts[2] ?? '').padEnd(7, '0'));
}
export const amountOf = (value: bigint) => `${value / 10_000_000n}.${String(value % 10_000_000n).padStart(7, '0')}`;
export const hashOf = (tx: Transaction) => Array.from(tx.hash(), byte => byte.toString(16).padStart(2, '0')).join('');

/** The account whose sequence number a transaction uses. */
export const sourceOf = ({ kind, treasury, wallet }: Plan) => (kind === 'pay' || kind === 'back' ? wallet : treasury);
export function destinationOf({ kind, treasury, wallet, to }: Plan): string {
  const destination = kind === 'open' || kind === 'buy' ? wallet : kind === 'back' ? treasury : to;
  if (!destination) throw new Error('No destination');
  return destination;
}

function operations(network: Network, plan: Plan) {
  const { kind, treasury, wallet, cents, xlm } = plan;
  const euro = new Asset(network.code, network.issuer), xlmAsset = Asset.native();
  switch (kind) {
    // Alprax pays the reserves, so the wallet never holds XLM. From then on both keys are
    // needed for everything, so the limits hold even for someone who takes out their key.
    case 'open': return [
      Operation.beginSponsoringFutureReserves({ sponsoredId: wallet }),
      Operation.createAccount({ destination: wallet, startingBalance: '0' }),
      Operation.changeTrust({ asset: euro, source: wallet }),
      Operation.setOptions({ source: wallet, signer: { ed25519PublicKey: treasury, weight: 1 },
        masterWeight: 1, lowThreshold: 2, medThreshold: 2, highThreshold: 2 }),
      Operation.endSponsoringFutureReserves({ source: wallet }),
    ];
    case 'buy': return [Operation.pathPaymentStrictReceive({ sendAsset: xlmAsset, sendMax: xlm, destination: wallet, destAsset: euro, destAmount: euros(cents), path: [] })];
    case 'pay': return [Operation.payment({ destination: destinationOf(plan), asset: euro, amount: euros(cents) })];
    case 'back': return [Operation.pathPaymentStrictSend({ sendAsset: euro, sendAmount: euros(cents), destination: treasury, destAsset: xlmAsset, destMin: xlm, path: [] })];
    case 'finish': return [Operation.payment({ destination: destinationOf(plan), asset: xlmAsset, amount: xlm })];
  }
}

/** `sequence` is the number the account used last. */
export function build(network: Network, plan: Plan, sequence: string, maxTime: number): Transaction {
  const builder = new TransactionBuilder(new Account(sourceOf(plan), sequence), { fee: OWN_FEE, networkPassphrase: network.passphrase, timebounds: { minTime: 0, maxTime } });
  for (const operation of operations(network, plan)) builder.addOperation(operation);
  if (plan.memo) builder.addMemo(plan.memo.type === 'id' ? Memo.id(plan.memo.value) : Memo.text(plan.memo.value));
  return builder.build();
}

/** Accepts only a transaction that does exactly this plan and nothing else. */
export function read(network: Network, envelope: string, plan: Plan): Transaction {
  if (typeof envelope !== 'string' || envelope.length > 3000) throw new Error('Unexpected transaction');
  const tx = TransactionBuilder.fromXDR(envelope, network.passphrase);
  if (!(tx instanceof Transaction) || !tx.timeBounds) throw new Error('Unexpected transaction');
  const expected = build(network, plan, String(BigInt(tx.sequence) - 1n), Number(tx.timeBounds.maxTime));
  if (hashOf(expected) !== hashOf(tx)) throw new Error('Unexpected transaction');
  return tx;
}
