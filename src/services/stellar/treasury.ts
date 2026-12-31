import { Account, Asset, FeeBumpTransaction, hash, Keypair, Networks, Operation, Transaction, TransactionBuilder } from '@stellar/stellar-sdk';
import { welcomeOperations } from './euro-account';
import { TOP_UP } from './top-up';
import { EURO, fromUnits, hex, toUnits } from './euro';

const horizon = 'https://horizon-testnet.stellar.org';
const friendbot = 'https://friendbot.stellar.org';
/** The most Alprax pays the network for each step of a transaction, in stroops. */
const FEE = '10000';
/** Euros move only between accounts Alprax has opened, and can be frozen. */
const ISSUER_FLAGS = 3; // AUTH_REQUIRED | AUTH_REVOCABLE

/** Helper accounts are opened this many at a time, as many as fit in one transaction. */
const HELPERS = 100;

export type LedgerAccount = {
  sequence: string;
  /** Spendable euros in the smallest unit, or null without a working euro balance. */
  euros: bigint | null;
  /** Set up for euros, but never allowed to hold any yet. */
  waiting: boolean;
  /** Payments from this account need Alprax's signature too. */
  cosigned: boolean;
  /** Only its own key can sign, as in an account that nobody has changed. */
  plain: boolean;
};

/** Alprax's own testnet account. It issues the test euros, pays the network fees
 * and reserves, and is the second signer of every account. Server only.
 */
export function createTreasury(secret: string, fetcher: typeof fetch = fetch) {
  const key = Keypair.fromSecret(secret);
  const publicKey = key.publicKey();

  /** Helpers hold only the ledger's minimum and sign nothing but openings. */
  const helper = (number: number) => Keypair.fromRawEd25519Seed(hash(new TextEncoder().encode(`alprax-helper:${number}:${secret}`)));

  async function request(url: string, init?: RequestInit, patience = 25_000) {
    const response = await fetcher(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(patience) });
    const text = await response.text();
    if (text.length > 262_144) throw new Error('Ledger unavailable');
    return { status: response.status, body: JSON.parse(text) };
  }

  async function readRaw(id: string) {
    const { status, body } = await request(`${horizon}/accounts/${id}`);
    if (status === 404) return null;
    if (status !== 200 || body?.account_id !== id || !/^\d{1,19}$/.test(body.sequence)
      || !Array.isArray(body.balances) || !Array.isArray(body.signers)) throw new Error('Ledger unavailable');
    return body;
  }

  /** Sends a signed transaction. False means that the ledger did not take it, or
   * that nobody knows: look the transaction up before drawing a conclusion. */
  async function submit(tx: Transaction | FeeBumpTransaction, patience?: number): Promise<boolean> {
    try {
      const { status, body } = await request(`${horizon}/transactions`, { method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: `tx=${encodeURIComponent(tx.toXDR())}` }, patience);
      return status === 200 && body?.successful === true;
    } catch { return false; }
  }

  return {
    publicKey,
    submit,

    async account(id: string): Promise<LedgerAccount | null> {
      const body = await readRaw(id);
      if (!body) return null;
      const line = body.balances.find((b: Record<string, unknown>) => b.asset_code === EURO && b.asset_issuer === publicKey);
      const weights = new Map<string, number>(body.signers.map((s: { key: string; weight: number }) => [s.key, s.weight]));
      const needed = body.thresholds?.med_threshold;
      return {
        sequence: body.sequence,
        euros: line?.is_authorized === true ? toUnits(line.balance) - toUnits(line.selling_liabilities ?? '0') : null,
        waiting: line?.is_authorized === false && toUnits(line.balance) === 0n,
        cosigned: needed === 2 && body.thresholds.high_threshold === 2 && body.signers.length === 2
          && weights.get(id) === 1 && weights.get(publicKey) === 1,
        plain: body.signers.length === 1 && weights.get(id) === 1,
      };
    },

    /** The treasury's next sequence number. Opens the treasury itself when the
     * test network doesn't have it, which happens at first and after a reset. */
    async sequence(): Promise<string> {
      let body = await readRaw(publicKey);
      if (!body) {
        await request(`${friendbot}/?addr=${publicKey}`);
        body = await readRaw(publicKey);
      }
      if (!body) throw new Error('Treasury unavailable');
      if (body.flags?.auth_required !== true || body.flags?.auth_revocable !== true) {
        const setup = new TransactionBuilder(new Account(publicKey, body.sequence), { fee: FEE, networkPassphrase: Networks.TESTNET })
          .addOperation(Operation.setOptions({ setFlags: ISSUER_FLAGS })).setTimeout(60).build();
        setup.sign(key);
        if (!await submit(setup)) throw new Error('Treasury unavailable');
        body = await readRaw(publicKey);
      }
      return body.sequence;
    },

    helperKey: (number: number) => helper(number).publicKey(),

    /** A helper's last used number. Opens the helpers that are still missing. Null
     * when someone else is doing that at this moment: try again soon. */
    async helperSequence(number: number): Promise<string | null> {
      const id = helper(number).publicKey();
      const body = await readRaw(id);
      if (body) return body.sequence;
      const builder = new TransactionBuilder(new Account(publicKey, await this.sequence()), { fee: FEE, networkPassphrase: Networks.TESTNET });
      const first = number - number % HELPERS;
      for (let n = first; n < first + HELPERS; n++) {
        builder.addOperation(Operation.createAccount({ destination: helper(n).publicKey(), startingBalance: '1' }));
      }
      const tx = builder.setTimeout(60).build();
      tx.sign(key);
      await submit(tx);
      return (await readRaw(id))?.sequence ?? null;
    },

    /** Adds the helper's and Alprax's signatures to what a helper carries, and pays the fee. */
    sponsorOpening(opening: Transaction, number: number): FeeBumpTransaction {
      opening.sign(helper(number));
      return this.sponsor(opening);
    },

    /** Sends the first euros to an account that needs Alprax's signature by now. */
    async welcome(id: string, patience?: number): Promise<void> {
      // The number is read before the account. So if the euros arrive some other way
      // after this look at the account, they use up the number and this can't pay twice.
      const sequence = await this.sequence();
      const account = await this.account(id);
      if (!account?.cosigned || !account.waiting) return;
      const builder = new TransactionBuilder(new Account(publicKey, sequence), { fee: FEE, networkPassphrase: Networks.TESTNET });
      for (const operation of welcomeOperations(publicKey, id)) builder.addOperation(operation);
      const tx = builder.setTimeout(60).build();
      tx.sign(key);
      await submit(tx, patience);
    },

    /** Fills an account up with test money. True when it has enough, false when nobody knows:
     * try again. A helper carries it, so that many people can do this at once. Its number is
     * read before the account, so the same person's tries can't add up. */
    async topUp(id: string, number: number): Promise<boolean> {
      const sequence = await this.helperSequence(number);
      const account = await this.account(id);
      if (sequence === null || !account?.cosigned || account.euros === null) return false;
      if (account.euros >= toUnits(String(TOP_UP.below))) return true;
      const tx = new TransactionBuilder(new Account(this.helperKey(number), sequence), { fee: '1000', networkPassphrase: Networks.TESTNET })
        .addOperation(Operation.payment({ source: publicKey, destination: id, asset: new Asset(EURO, publicKey), amount: fromUnits(toUnits(String(TOP_UP.to)) - account.euros) }))
        .setTimeout(60).build();
      return submit(this.sponsorOpening(tx, number), 15_000);
    },

    /** A signed payment that gives a bill's money back. Save it before sending it: the
     * same one can enter the ledger only once, however often it is sent. */
    async refund(id: string, units: bigint, maxTime: number) {
      const sequence = await this.sequence();
      const tx = new TransactionBuilder(new Account(publicKey, sequence), { fee: FEE, networkPassphrase: Networks.TESTNET, timebounds: { minTime: 0, maxTime } })
        .addOperation(Operation.payment({ destination: id, asset: new Asset(EURO, publicKey), amount: fromUnits(units) })).build();
      tx.sign(key);
      return { hash: hex(tx.hash()), envelope: tx.toXDR() };
    },

    sendSaved: (envelope: string) => submit(TransactionBuilder.fromXDR(envelope, Networks.TESTNET), 15_000),

    /** Whether a transaction is in the ledger. Null when the ledger doesn't know it. */
    async applied(id: string): Promise<boolean | null> {
      const { status, body } = await request(`${horizon}/transactions/${id}`);
      if (status === 404) return null;
      if (status !== 200 || body?.hash !== id || typeof body.successful !== 'boolean') throw new Error('Ledger unavailable');
      return body.successful;
    },

    /** Whether the ledger has closed after this moment, in seconds. */
    async closedAfter(seconds: number): Promise<boolean> {
      const { status, body } = await request(`${horizon}/ledgers?order=desc&limit=1`);
      return status === 200 && Date.parse(body?._embedded?.records?.[0]?.closed_at) / 1000 > seconds;
    },

    /** Adds Alprax's signature and pays the fee. The payment keeps its own hash. */
    sponsor(payment: Transaction): FeeBumpTransaction {
      payment.sign(key);
      const paid = TransactionBuilder.buildFeeBumpTransaction(publicKey, FEE, payment, Networks.TESTNET);
      paid.sign(key);
      return paid;
    },
  };
}
export type Treasury = ReturnType<typeof createTreasury>;
