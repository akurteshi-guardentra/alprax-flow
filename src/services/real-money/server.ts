import { Keypair, StrKey, TransactionBuilder, type Transaction } from '@stellar/stellar-sdk';
import { createVerifiedOwnerVerifier, type VerifiedAuthClient } from '../../../supabase/functions/_shared/payment-identity-adapter.ts';
import { secondStepMissing } from '../../../supabase/functions/_shared/second-step.ts';
import { readBody } from '../../../supabase/functions/_shared/bounded-json-body.ts';
import type { Network } from './network';
import { atLeast, atMost, createLedger } from './ledger';
import { createLocks, LOCK_VERSION, toText } from './locks';
import { amountOf, build, destinationOf, euros, hashOf, read, sourceOf, units, VALID_SECONDS, type Kind, type Plan } from './transaction';

type Rpc = (name: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }>;
type Configuration = {
  network: Network;
  auth: VerifiedAuthClient;
  /** Calls the real_money_* database functions with the service role. */ rpc: Rpc;
  /** Alprax's real-money account: pays fees and reserves, and is every wallet's second signer. */ treasurySecret: string;
  /** Locks the wallets' keys. */ walletSecret: string;
  allowedOrigins: string[];
  fetcher?: typeof fetch;
  nowSeconds?: () => number;
  wait?: (ms: number) => Promise<void>;
};
type Payment = { kind: Kind; owner: string; source: string; destination: string; hash: string; cents: number; xlm: string; envelope: string;
  sequence: string; max_time: string; created_at: string; state: 'reserved' | 'confirmed' | 'failed' | 'expired' };
type Person = { open: boolean; slot: number; locked_key: string | null; lock_version: number | null; source: string | null; secret: string | null; opened: boolean;
  other: string | null; payment_cents: number; day_left_cents: number; buy_left_cents: number;
  return_address: string | null; return_memo_type: 'id' | 'text' | null; return_memo: string | null; payments: Payment[] };

class Refusal extends Error { constructor(readonly reason: string) { super(reason); } }

/** The most Alprax pays the network for each step of a transaction, in stroops: 0.01 XLM. */
const FEE = '100000';
/** What stays in Alprax's account for fees: 1 XLM. */
const FEE_ROOM = 10_000_000n;
/** Reserves for one wallet: account, euro line and second signer. */
const WALLET_RESERVE = 20_000_000n;
/** The ledger's clock must be this far past the time limit before a payment counts as expired. */
const MARGIN_SECONDS = 60;
const KINDS: string[] = ['open', 'buy', 'pay', 'back', 'finish'];

/** The real-money test for the owner's two accounts. Nobody else gets past `person()`. */
export function createRealMoneyServer(config: Configuration) {
  const { network, rpc, auth, nowSeconds = () => Math.floor(Date.now() / 1000), wait = ms => new Promise<void>(done => setTimeout(done, ms)) } = config;
  const key = Keypair.fromSecret(config.treasurySecret), treasury = key.publicKey();
  const locks = createLocks({ [LOCK_VERSION]: config.walletSecret });
  const ledger = createLedger(network, config.fetcher);
  const verifyOwner = createVerifiedOwnerVerifier({ auth: { getUser: async token => {
    const result = await auth.auth.getUser(token) as { data?: { user?: Parameters<typeof secondStepMissing>[1] | null } } | null;
    const user = result?.data?.user;
    return user && secondStepMissing(token, user) ? { data: { user: null }, error: null } : result;
  } } });

  async function call<T>(name: string, args: Record<string, unknown>): Promise<T | null> {
    const { data, error } = await rpc(`real_money_${name}`, args);
    if (error) {
      const { code, details, detail } = error as { code?: string; details?: string; detail?: string };
      if (code === 'AX001') throw new Refusal(details ?? detail ?? 'refused');
      throw new Error('Database unavailable');
    }
    return (data ?? null) as T | null;
  }
  async function person(owner: string): Promise<Person> {
    const found = await call<Person>('person', { p_owner: owner });
    if (!found) throw new Refusal('not-yours');
    return found;
  }

  function planFor(me: Person, kind: Kind, cents: number, xlm: string): Plan {
    if (!me.source) throw new Refusal('not-allowed');
    if (kind === 'pay' && !me.other) throw new Refusal('other-not-ready');
    if (kind === 'finish' && !me.return_address) throw new Refusal('no-return-address');
    return { kind, treasury, wallet: me.source, cents, xlm,
      ...(kind === 'pay' && { to: me.other! }), ...(kind === 'finish' && { to: me.return_address!,
        ...(me.return_memo && { memo: { type: me.return_memo_type!, value: me.return_memo } }) }) };
  }

  /** Adds Alprax's signature and pays the fee. The transaction keeps its own hash. */
  function sponsor(tx: Transaction) {
    tx.sign(key);
    const paid = TransactionBuilder.buildFeeBumpTransaction(key, FEE, tx, network.passphrase);
    paid.sign(key);
    return paid;
  }

  /** Brings a saved payment to its end, or as far as it gets now. The same transaction can
   * enter the ledger only once, however often it is sent. */
  async function settle(payment: Payment): Promise<Payment> {
    if (payment.state !== 'reserved') return payment;
    const record = async (state: string, number: number) => (await call<Payment>('settle', { p_hash: payment.hash, p_state: state, p_ledger: number }))!;
    for (let tries = 0; tries < 4; tries++) {
      if (tries) await wait(1500);
      // Read in this order: the account is then at least as new as the ledger.
      const latest = await ledger.latest();
      const account = await ledger.account(payment.source);
      const found = await ledger.find(payment.hash);
      if (found) return record(found.successful ? 'confirmed' : 'failed', found.ledger);
      if (latest.closedAt > Number(payment.max_time) + MARGIN_SECONDS) {
        // Its number was never used, so it isn't in the ledger, and now it is too late for it.
        return account && BigInt(account.sequence) < BigInt(payment.sequence) ? record('expired', latest.sequence) : payment;
      }
      if (tries === 0 && nowSeconds() < Number(payment.max_time)) {
        await ledger.submit(sponsor(TransactionBuilder.fromXDR(payment.envelope, network.passphrase) as Transaction));
      }
    }
    return payment;
  }
  /** An earlier payment of this account comes first. True when nothing is open any more. */
  async function clear(source: string): Promise<boolean> {
    const earlier = await call<Payment>('waiting', { p_source: source });
    return !earlier || (await settle(earlier)).state !== 'reserved';
  }

  /** The limits in XLM, or a reason why it can't be done now. */
  async function check(plan: Plan): Promise<{ sequence: string; xlm: string }> {
    const { kind, cents, wallet } = plan;
    const [alprax, mine, price] = await Promise.all([ledger.account(treasury), ledger.account(wallet), kind === 'buy' || kind === 'back' ? ledger.price(cents) : null]);
    if (!alprax || alprax.xlm < FEE_ROOM) throw new Refusal('needs-xlm');
    const spare = alprax.xlm - FEE_ROOM;
    if (kind === 'open') {
      if (mine) throw new Refusal('not-allowed');
      if (spare < WALLET_RESERVE) throw new Refusal('needs-xlm');
      return { sequence: alprax.sequence, xlm: '0.0000000' };
    }
    if (kind === 'finish') {
      if (spare < FEE_ROOM) throw new Refusal('nothing-left');
      return { sequence: alprax.sequence, xlm: amountOf(spare) };
    }
    if (!mine || mine.euros === null) throw new Refusal('not-allowed');
    if (kind !== 'pay' && !price) throw new Refusal('no-fair-price');
    if (kind === 'buy') {
      const xlm = atMost(price!.cost);
      if (units(xlm) > spare) throw new Refusal('needs-xlm');
      return { sequence: alprax.sequence, xlm };
    }
    if (mine.euros < units(euros(cents))) throw new Refusal('too-little');
    return { sequence: mine.sequence, xlm: kind === 'back' ? atLeast(price!.brings) : '0.0000000' };
  }

  // Routes ---------------------------------------------------------------------

  async function state(owner: string) {
    let me = await person(owner);
    // Whatever is still open is brought to its end by looking.
    const open = me.payments.filter(payment => payment.state === 'reserved');
    if (open.length) {
      for (const payment of open) await settle(payment);
      me = await person(owner);
    }
    const [alprax, mine] = await Promise.all([ledger.account(treasury), me.opened ? ledger.account(me.source!) : null]);
    return { status: 'ok', open: me.open, slot: me.slot, ready: me.opened, wallet: me.source, other: me.other,
      treasury, treasuryXlm: amountOf(alprax?.xlm ?? 0n), euros: mine?.euros == null ? null : String(mine.euros),
      paymentCents: me.payment_cents, dayLeftCents: me.day_left_cents, buyLeftCents: me.buy_left_cents,
      returnTo: me.return_address && { address: me.return_address, memo: me.return_memo, memoType: me.return_memo_type },
      payments: me.payments.map(({ kind, source, hash, cents, xlm, state, created_at }) => ({ kind, out: source === me.source, hash, cents, xlm, state, at: created_at })) };
  }

  /** The key for this person's wallet, and the wallet if there is one. */
  async function unlock(owner: string) {
    let me = await person(owner);
    if (!me.open) throw new Refusal('closed');
    if (!me.locked_key) me = (await call<Person>('save_key', { p_owner: owner, p_locked_key: await locks.make(owner), p_version: LOCK_VERSION }))!;
    return { status: 'ok', key: toText(await locks.open(me.locked_key!, me.lock_version!, owner)), wallet: me.source, secret: me.secret };
  }

  async function saveWallet(owner: string, { wallet, secret }: Record<string, unknown>) {
    if (typeof wallet !== 'string' || typeof secret !== 'string' || !StrKey.isValidEd25519PublicKey(wallet)
      || wallet === treasury || !/^[A-Za-z0-9+/=]{60,400}$/.test(secret)) throw new Refusal('not-allowed');
    const me = await call<Person>('save_wallet', { p_owner: owner, p_source: wallet, p_secret: secret });
    if (!me) throw new Refusal('not-yours');
    return { status: 'ok', wallet: me.source, secret: me.secret };
  }

  const asked = ({ kind, cents }: Record<string, unknown>) => {
    if (!KINDS.includes(kind as string) || !Number.isInteger(cents) || (cents as number) < 0 || (cents as number) > 1_000_000
      || ((cents as number) > 0) !== (kind === 'buy' || kind === 'pay' || kind === 'back')) throw new Refusal('not-allowed');
    return { kind: kind as Kind, cents: cents as number };
  };

  /** A transaction ready to be looked at, and signed where the person's key is needed. */
  async function prepare(owner: string, body: Record<string, unknown>) {
    const { kind, cents } = asked(body), me = await person(owner);
    if (!me.open) throw new Refusal('closed');
    const plan = planFor(me, kind, cents, '0.0000000');
    if (!await clear(sourceOf(plan))) throw new Refusal('waiting');
    const { sequence, xlm } = await check(plan);
    return { status: 'ok', cents, xlm, envelope: build(network, { ...plan, xlm }, sequence, nowSeconds() + VALID_SECONDS).toXDR() };
  }

  /** Sends a prepared transaction once. Safe to repeat with the same one until there is an answer. */
  async function send(owner: string, body: Record<string, unknown>) {
    const { kind, cents } = asked(body), me = await person(owner);
    if (typeof body.xlm !== 'string' || !/^\d{1,9}\.\d{7}$/.test(body.xlm)) throw new Refusal('not-allowed');
    const plan = planFor(me, kind, cents, body.xlm), tx = read(network, String(body.envelope), plan);
    const hash = hashOf(tx), now = nowSeconds(), maxTime = Number(tx.timeBounds!.maxTime);
    // Only the wallet's own key may have signed. Alprax adds its signature after the database agreed.
    const signedByPerson = kind === 'open' || kind === 'pay' || kind === 'back';
    if (tx.signatures.length !== Number(signedByPerson)
      || (signedByPerson && !Keypair.fromPublicKey(me.source!).verify(tx.hash(), tx.signatures[0].signature))) throw new Refusal('not-allowed');
    let payment = await call<Payment>('find', { p_hash: hash });
    if (payment && payment.owner !== owner) throw new Refusal('not-allowed');
    if (!payment) {
      if (maxTime <= now) throw new Refusal('too-late');
      if (maxTime > now + VALID_SECONDS) throw new Refusal('not-allowed');
      if (!await clear(sourceOf(plan))) throw new Refusal('waiting');
      const fresh = await check(plan);
      // The price comes from the browser, so it must be close to today's.
      if (kind === 'buy' && units(body.xlm) * 100n > units(fresh.xlm) * 102n) throw new Refusal('retry');
      if (kind === 'back' && units(body.xlm) * 102n < units(fresh.xlm) * 100n) throw new Refusal('retry');
      if (kind === 'finish' && units(body.xlm) > units(fresh.xlm)) throw new Refusal('retry');
      if (BigInt(fresh.sequence) + 1n !== BigInt(tx.sequence)) throw new Refusal('retry');
      payment = (await call<Payment>('reserve', { p_owner: owner, p_kind: kind, p_treasury: treasury, p_source: sourceOf(plan), p_destination: destinationOf(plan),
        p_hash: hash, p_cents: cents, p_xlm: body.xlm, p_envelope: tx.toXDR(), p_sequence: tx.sequence, p_max_time: String(maxTime) }))!;
    }
    return { status: (await settle(payment)).state, hash };
  }

  const routes = new Map<string, (owner: string, body: Record<string, unknown>) => Promise<object>>(
    [['/state', state], ['/unlock', unlock], ['/wallet', saveWallet], ['/prepare', prepare], ['/send', send]]);
  const reply = (status: number, body: object) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

  async function answer(request: Request): Promise<Response> {
    const run = routes.get(new URL(request.url).pathname.replace(/^(\/functions\/v1)?\/real-money-test/, ''));
    if (!run) return reply(404, { error: 'Not found' });
    if (request.method === 'OPTIONS') return new Response(null, { status: 204 });
    if (request.method !== 'POST') return reply(405, { error: 'Method not allowed' });
    const token = /^Bearer (\S{1,16384})$/.exec(request.headers.get('Authorization') ?? '')?.[1];
    const owner = token && await verifyOwner(token).catch(() => null);
    if (!owner) return reply(401, { error: 'Unauthorized' });
    let body: Record<string, unknown>;
    try {
      body = await readBody(request, 10_000) as Record<string, unknown>;
      if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('Invalid body');
    } catch { return reply(400, { error: 'Invalid request' }); }
    try { return reply(200, await run(owner, body)); }
    catch (error) {
      if (error instanceof Refusal) return reply(200, { status: 'refused', reason: error.reason });
      // Nothing is known, so the browser has to ask again. Never says why.
      return reply(503, { status: 'unknown' });
    }
  }

  return async (request: Request): Promise<Response> => {
    const origin = request.headers.get('Origin'), allowed = origin !== null && config.allowedOrigins.includes(origin);
    const response = origin !== null && !allowed ? new Response(null, { status: 403 }) : await answer(request);
    response.headers.set('Vary', 'Origin');
    if (allowed) {
      response.headers.set('Access-Control-Allow-Origin', origin);
      response.headers.set('Access-Control-Allow-Methods', 'POST');
      response.headers.set('Access-Control-Allow-Headers', 'authorization, content-type');
    }
    return response;
  };
}
