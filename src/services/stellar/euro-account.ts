import { Account, Networks, Operation, Transaction, TransactionBuilder } from '@stellar/stellar-sdk';
import { assetFromName, euroName } from './euro';

/** Test money everyone starts with. */
export const WELCOME_EUROS = '250';

type Opening = { alprax: string; owner: string; exists: boolean };

/** What it takes to hold euros without ever holding XLM. Alprax pays for all of it.
 *
 * The account also gets Alprax as a second signer, and from then on a payment
 * needs both signatures. So the limits, the ID check and the emergency stop hold
 * even for someone who takes out their own key.
 *
 * An account that already exists gets no euros here: its owner could add a key of
 * their own just before. Alprax sends them once it has seen both keys in place.
 */
function openingOperations({ alprax, owner, exists }: Opening) {
  const asset = assetFromName(euroName(alprax));
  return [
    Operation.beginSponsoringFutureReserves({ sponsoredId: owner }),
    ...(exists ? [] : [Operation.createAccount({ destination: owner, startingBalance: '0' })]),
    Operation.changeTrust({ asset, source: owner }),
    Operation.setOptions({ source: owner, signer: { ed25519PublicKey: alprax, weight: 1 },
      masterWeight: 1, lowThreshold: 1, medThreshold: 2, highThreshold: 2 }),
    Operation.endSponsoringFutureReserves({ source: owner }),
    ...(exists ? [] : welcomeOperations(alprax, owner)),
  ];
}

/** Lets the account hold euros, and sends the test money everyone starts with. */
export function welcomeOperations(alprax: string, owner: string) {
  const asset = assetFromName(euroName(alprax));
  return [
    Operation.setTrustLineFlags({ trustor: owner, asset, flags: { authorized: true } }),
    Operation.payment({ destination: owner, asset, amount: WELCOME_EUROS }),
  ];
}

export function buildOpening(opening: Opening & { sequence: string; maxTime: number }): Transaction {
  const builder = new TransactionBuilder(new Account(opening.alprax, opening.sequence), {
    fee: '1000', networkPassphrase: Networks.TESTNET, timebounds: { minTime: 0, maxTime: opening.maxTime },
  });
  for (const operation of openingOperations(opening)) builder.addOperation(operation);
  return builder.build();
}

/** Reads an opening and proves it is exactly the one above, for this owner.
 * The browser uses it before signing, so a wrong reply can't get anything else signed. */
export function readOpening(envelope: string, alprax: string, owner: string): Transaction {
  const tx = TransactionBuilder.fromXDR(envelope, Networks.TESTNET);
  if (!(tx instanceof Transaction) || tx.source !== alprax || alprax === owner || !tx.timeBounds) throw new Error('Unexpected account setup');
  const same = [true, false].some(exists => {
    const expected = buildOpening({ alprax, owner, exists, sequence: String(BigInt(tx.sequence) - 1n), maxTime: Number(tx.timeBounds!.maxTime) });
    return expected.hash().every((byte, i) => byte === tx.hash()[i]);
  });
  if (!same) throw new Error('Unexpected account setup');
  return tx;
}
