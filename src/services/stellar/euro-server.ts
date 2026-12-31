import { Keypair, Networks, StrKey } from '@stellar/stellar-sdk';
import { createVerifiedOwnerVerifier, type VerifiedAuthClient } from '../../../supabase/functions/_shared/payment-identity-adapter.ts';
import type { AttemptRpc } from '../../../supabase/functions/_shared/payment-attempt-repository.ts';
import { readBody } from '../../../supabase/functions/_shared/bounded-json-body.ts';
import { buildOpening, readOpening } from './euro-account';
import { readEuroPayment } from './euro-payment';
import { euroName, toUnits } from './euro';
import { TOP_UP } from './top-up';
import type { createStellarRecoveryRuntime } from './recovery-runtime';
import type { Treasury } from './treasury';
import type { BillCollector } from './bill-collector';
import { createBillRoutes } from './bill-server';
import { refusalReason, refused, type Call } from './server-answers';

type Recovery = ReturnType<typeof createStellarRecoveryRuntime>;
type Dependencies = { auth: VerifiedAuthClient; rpc: AttemptRpc; treasury: Treasury; recover: Recovery; recoverFor: (owner: string) => Recovery; nowSeconds: () => number;
  /** Takes the money for bills to the companies. */
  collector: BillCollector };

const network = Networks.TESTNET;
/** Time to answer the person's browser before an opening runs out. */
const OPENING_SECONDS = 120;
/** Test euros without XLM: opening an account, and paying from it. */
export function createEuroRoutes({ auth, rpc, treasury, recover, recoverFor, nowSeconds, collector }: Dependencies) {
  const verifyOwner = createVerifiedOwnerVerifier(auth);

  async function call(name: string, args: Record<string, unknown>): Promise<Record<string, unknown>> {
    const { data, error } = await rpc(name, args);
    if (error) throw error;
    const row = Array.isArray(data) ? data[0] : data;
    if (!row || typeof row !== 'object') throw new Error('Unexpected database answer');
    return row as Record<string, unknown>;
  }

  /** The helper account that carries this person's opening, or null when all are busy. */
  async function lendHelper(owner: string): Promise<number | null> {
    const { number } = await call('lend_helper', { p_owner: owner });
    return typeof number === 'number' ? number : null;
  }

  async function prepare({ owner, body: { source } }: Call) {
    const account = await treasury.account(source);
    if (account?.cosigned && account.euros !== null) return { status: 'ready' };
    if (account && !account.plain && !account.cosigned) return refused('unsupported');
    const helper = await lendHelper(owner);
    const sequence = helper === null ? null : await treasury.helperSequence(helper);
    if (helper === null || sequence === null) return { status: 'retry' };
    const opening = buildOpening({ alprax: treasury.publicKey, helper: treasury.helperKey(helper), owner: source,
      exists: account !== null, sequence, maxTime: nowSeconds() + OPENING_SECONDS });
    return { status: 'sign', envelope: opening.toXDR() };
  }

  async function open({ owner, body: { source, envelope } }: Call) {
    const opening = readOpening(envelope, treasury.publicKey, source);
    // Only the holder of the key can sign, so the signature proves whose account it is.
    if (opening.signatures.length !== 1 || !Keypair.fromPublicKey(source).verify(opening.hash(), opening.signatures[0].signature)) {
      throw new Error('Invalid signature');
    }
    // A second key of the person's own could outvote Alprax, so such an account stays closed.
    const before = await treasury.account(source);
    if (before?.cosigned && before.euros !== null) return { status: 'ready' };
    if (before && !before.plain && !before.cosigned) return refused('unsupported');
    // Took too long, and the helper may carry someone else's opening by now.
    const helper = await lendHelper(owner);
    if (helper === null || treasury.helperKey(helper) !== opening.source) return { status: 'retry' };
    // Saved first: a lost answer must not leave an open account without its owner.
    try { await call('open_wallet', { p_owner: owner, p_network: network, p_source: source }); }
    catch (error) {
      const reason = refusalReason(error);
      if (reason) return refused(reason);
      throw error;
    }
    await treasury.submit(treasury.sponsorOpening(opening, helper));
    let account = await treasury.account(source);
    if (account && !account.cosigned && !account.plain) return refused('unsupported'); // The key was added at the last moment.
    // Only now can nobody add a key without Alprax, so the euros are safe to send.
    if (account?.cosigned && account.waiting) {
      await treasury.welcome(source, 8_000);
      account = await treasury.account(source);
    }
    if (!account?.cosigned || account.euros === null) return { status: 'retry' };
    // The account is open, whatever happens here. A helper not given back is free again after two minutes.
    await call('return_helper', { p_owner: owner }).catch(() => {});
    return { status: 'ready' };
  }

  /** Sends a signed payment once. A bill has its own way of being recorded, and Alprax itself gets the money. */
  async function send({ owner, token, signal, body }: Call, bill?: { reserve: string; args: Record<string, unknown> }) {
    const { source, destination, amount } = body;
    const payment = readEuroPayment(body.envelope, { source, destination, amount }, treasury.publicKey, nowSeconds(), !!bill);
    const settle = (attempt: { attemptId?: string; hash?: string }) => recover({ token, source, signal, ...attempt });
    // A repeated request finds its own payment, whatever became of it.
    const known = await settle({ hash: payment.hash });
    if (known.status !== 'absent' && known.status !== 'unresolved') return known;
    if (known.status === 'absent') {
      if (known.open) return refused('waiting');
      const [sender, receiver] = await Promise.all([treasury.account(source), bill ? null : treasury.account(destination)]);
      if (!sender?.cosigned || sender.euros === null) return refused('not-open');
      if (!bill && receiver?.euros == null) return refused('cannot-receive');
      if (sender.euros < BigInt(payment.units)) return refused('too-little');
      if (BigInt(sender.sequence) + 1n !== BigInt(payment.sequence)) return refused('retry');
    }
    let reservation: Record<string, unknown>;
    try {
      reservation = await call(bill?.reserve ?? 'reserve_attempt', { ...bill?.args, p_owner: owner, p_network: network, p_source: source, p_destination: destination,
        p_hash: payment.hash, p_amount: payment.units, p_fee: payment.fee, p_sequence: payment.sequence, p_max_time: payment.maxTime,
        p_asset: euroName(treasury.publicKey) });
    } catch (error) {
      const reason = refusalReason(error);
      if (reason) return refused(reason);
      throw error;
    }
    const attemptId = String(reservation.attempt_id);
    const saved = await call('read_attempt', { p_owner: owner, p_id: attemptId });
    // Another payment of this account got in first.
    if (saved.hash !== payment.hash) return refused('waiting');
    // The same transaction can enter the ledger only once, however often it is sent.
    if (saved.state === 'reserved') await treasury.submit(treasury.sponsor(payment.tx));
    // The ledger may need a moment to show what it has just accepted.
    for (let tries = 0; ; tries++) {
      const outcome = await settle({ attemptId });
      if (outcome.status !== 'unresolved' || tries === 3) return outcome;
      await new Promise(resolve => setTimeout(resolve, 1000));
    }
  }

  /** What became of a payment. 'absent' is final: it never went and never will. */
  async function check({ owner, token, signal, body: { source, hash } }: Call) {
    const outcome = await recover({ token, source, signal, hash });
    if (outcome.status !== 'absent') return outcome;
    const { abandoned } = await call('abandon_attempt', { p_owner: owner, p_network: network, p_source: source, p_hash: hash });
    return abandoned === true ? outcome : recover({ token, source, signal, hash });
  }

  /** More test money for someone who has little left. The limit on sending keeps it small: spending comes first. */
  async function topUp({ owner, body: { source } }: Call) {
    await call('resolve_wallet', { p_owner: owner, p_network: network, p_source: source }); // Fails for someone else's.
    const { block } = await call('payment_limits', { p_owner: owner });
    if (block) return refused(String(block));
    const account = await treasury.account(source);
    if (!account?.cosigned || account.euros === null) return refused('not-open');
    if (account.euros >= toUnits(String(TOP_UP.below))) return refused('enough');
    // The same helper for all of this person's tries, for longer than one of them can still arrive.
    const helper = await lendHelper(owner);
    if (helper === null) return { status: 'retry' };
    for (let tries = 0; tries < 3; tries++) if (await treasury.topUp(source, helper)) return { status: 'ready' };
    return { status: 'retry' };
  }

  async function limits({ owner }: Call) {
    return { status: 'ok', ...(await call('payment_limits', { p_owner: owner })) };
  }

  const reply = (status: number, body: object) => new Response(JSON.stringify(body), { status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

  const route = (fields: string[], run: (call: Call) => Promise<object>) => async (request: Request): Promise<Response> => {
    if (request.method !== 'POST') return reply(405, { error: 'Method not allowed' });
    const token = /^Bearer (\S{1,16384})$/.exec(request.headers.get('Authorization') ?? '')?.[1];
    const owner = token && await verifyOwner(token).catch(() => null);
    if (!token || !owner) return reply(401, { error: 'Unauthorized' });
    let body: Record<string, string>;
    try {
      body = await readBody(request, 10_000) as Record<string, string>;
      if (!body || typeof body !== 'object' || Object.keys(body).sort().join() !== [...fields].sort().join()
        || Object.values(body).some(value => typeof value !== 'string' || !value)
        || (fields.includes('source') && !StrKey.isValidEd25519PublicKey(body.source))) throw new Error('Invalid body');
    } catch { return reply(400, { error: 'Invalid request' }); }
    try { return reply(200, await run({ owner, token, signal: request.signal, body })); }
    // Nothing is known, so the browser has to ask what happened. Never says why.
    catch { return reply(503, { status: 'unresolved' }); }
  };

  const bills = createBillRoutes({ call, send, recover, recoverFor, treasury, collector, nowSeconds });
  /** The only route without a person. Its ticket comes from the database and works once. */
  const finishBills = async (request: Request): Promise<Response> => {
    if (request.method !== 'POST') return reply(405, { error: 'Method not allowed' });
    try {
      const { ticket } = await readBody(request, 1_000) as { ticket?: unknown };
      if (typeof ticket !== 'string' || !/^[0-9a-f-]{72}$/.test(ticket)) return reply(401, { error: 'Unauthorized' });
      return await bills.finish(ticket, request.signal) ? reply(200, { status: 'ok' }) : reply(401, { error: 'Unauthorized' });
    } catch { return reply(503, { status: 'unresolved' }); }
  };
  return {
    '/account/prepare': route(['source'], prepare),
    '/account/open': route(['source', 'envelope'], open),
    '/pay': route(['source', 'destination', 'amount', 'envelope'], call => send(call)),
    '/check': route(['source', 'hash'], check),
    '/top-up': route(['source'], topUp),
    '/limits': route([], limits),
    '/bills/look-up': route(['company', 'code'], bills.lookUp),
    '/bills/pay': route(['source', 'bill', 'envelope'], bills.pay),
    '/bills/progress': route(['bill'], bills.progress),
    '/bills/finish': finishBills,
  };
}
