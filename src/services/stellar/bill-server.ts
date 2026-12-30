import type { BillCollector } from './bill-collector';
import { refusalReason, refused, type Call } from './server-answers';
import { fromUnits } from './euro';
import type { createStellarRecoveryRuntime } from './recovery-runtime';
import type { Treasury } from './treasury';

type Row = Record<string, unknown>;
type Recover = ReturnType<typeof createStellarRecoveryRuntime>;
type Dependencies = {
  call: (name: string, args: Row) => Promise<Row>;
  send: (call: Call, bill: { reserve: string; args: Row }) => Promise<{ status: string; reason?: string }>;
  recover: Recover;
  /** The same for an owner whom the database named, instead of a person's sign-in. */
  recoverFor: (owner: string) => Recover;
  treasury: Treasury; collector: BillCollector;
  nowSeconds: () => number;
};
/** How long a refund can still go through before a new one is made. */
const REFUND_SECONDS = 120;
/** The ledger forgets old transactions. After this, a person has to look at an unfinished refund. */
const REFUND_CERTAIN_SECONDS = 7 * 86_400;
/** Starts no more bills after this, so that the server isn't cut off in the middle of one. */
const FINISH_SECONDS = 40;
const UNITS_PER_CENT = 100_000n;
const isId = (value: string) => /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);

/** Looking up bills, paying them, and giving the money back when a company refuses it. */
export function createBillRoutes({ call, send, recover, recoverFor, treasury, collector, nowSeconds }: Dependencies) {
  const read = (owner: string, id: string) => {
    if (!isId(id)) throw new Error('Unknown bill');
    return call('read_bill', { p_owner: owner, p_bill: id });
  };

  async function lookUp({ owner, body: { company, code: typed } }: Call) {
    const code = typed.replace(/[\s.\-/]/g, '').toUpperCase();
    if (!/^[A-Z]{0,3}\d{4,10}$/.test(code)) return refused('unknown');
    try {
      await call('look_up_bill', { p_owner: owner, p_company: company });
      const found = await collector.lookUp(company, code);
      if (typeof found === 'string') return refused(found);
      const { id } = await call('save_bill', { p_owner: owner, p_company: company, p_code: code, p_holder: found.holder,
        p_period: found.period, p_due: found.due, p_cents: found.cents });
      return { status: 'ok', bill: { id, company, code, ...found } };
    } catch (error) {
      const reason = refusalReason(error);
      if (reason) return refused(reason);
      throw error;
    }
  }

  /** Gives the money back exactly once. True when it is back. */
  async function giveBack(owner: string, bill: Row): Promise<boolean> {
    for (let tries = 0; tries < 2; tries++) {
      const hash = bill.refund_hash as string | null;
      if (hash) {
        let applied = await treasury.applied(hash);
        if (applied === null) {
          await treasury.sendSaved(String(bill.refund_envelope));
          applied = await treasury.applied(hash);
        }
        if (applied) return (await call('bill_returned', { p_owner: owner, p_bill: bill.id, p_hash: hash })).returned === true;
        // Not known, so a new refund could pay twice. Only a refund that failed for good,
        // or that can't arrive any more, makes room for another.
        if (applied === null && !await isOver(hash, Number(bill.refund_max_time))) return false;
      }
      const maxTime = nowSeconds() + REFUND_SECONDS;
      const next = await treasury.refund(String(bill.source), BigInt(String(bill.cents)) * UNITS_PER_CENT, maxTime);
      // Answers with the refund that counts, which may be one from another request.
      bill = await call('refund_bill', { p_owner: owner, p_bill: bill.id, p_expired: hash ?? '', p_hash: next.hash, p_envelope: next.envelope, p_max_time: String(maxTime) });
    }
    return false;
  }

  /** Whether a refund's time has passed without it. The ledger must be a minute further,
   * so that a copy of it that lags a little can't mislead us. */
  const isOver = async (hash: string, maxTime: number) => nowSeconds() < maxTime + REFUND_CERTAIN_SECONDS
    && await treasury.closedAfter(maxTime + 60) && await treasury.applied(hash) === null;

  /** Takes a bill as far as it can go now, and says where it is. Safe to repeat. */
  async function advance({ owner, token, signal }: Pick<Call, 'owner' | 'token' | 'signal'>, id: string, settle = recover): Promise<{ status: string }> {
    let bill = await read(owner, id);
    if (bill.state === 'paying') {
      const { status } = await settle({ token, source: String(bill.source), signal, hash: String(bill.hash) });
      if (status !== 'confirmed') return { status: status === 'failed' || status === 'expired' ? 'not-sent' : 'paying' };
    }
    if (bill.state === 'paying' || bill.state === 'paid') {
      const answer = await collector.settle({ reference: String(bill.id), company: String(bill.company), code: String(bill.code),
        period: String(bill.period), cents: Number(bill.cents), paidAt: bill.paid_at ? new Date(String(bill.paid_at)) : null })
        .catch(() => ({ status: 'waiting' as const })); // Nobody knows, so ask again later.
      bill = await call('settle_bill', { p_owner: owner, p_bill: id, p_state: answer.status === 'waiting' ? 'paid' : answer.status,
        p_receipt: answer.status === 'confirmed' ? answer.receipt : null });
    }
    if (bill.state === 'refused' && await giveBack(owner, bill).catch(() => false)) return { status: 'returned' };
    return { status: String(bill.state) };
  }

  async function pay(request: Call) {
    const { owner, body: { source, bill: id, envelope } } = request;
    const bill = await read(owner, id);
    // The amount comes from the bill that was looked up, never from the browser.
    const amount = fromUnits(BigInt(String(bill.cents)) * UNITS_PER_CENT);
    const outcome = await send({ ...request, body: { source, destination: treasury.publicKey, amount, envelope } },
      { reserve: 'reserve_bill', args: { p_bill: id } });
    if (outcome.status !== 'confirmed') return outcome;
    // The money is with Alprax. Whatever goes wrong from here on is picked up by /bills/progress.
    const { status } = await advance(request, id).catch(() => ({ status: 'paid' }));
    return { ...outcome, bill: status };
  }

  const progress = (request: Call) => advance(request, request.body.bill);

  /** Goes on with bills that were left open, one after the other, because each refund
   * needs the treasury's next number. The database starts this with a ticket for one use. */
  async function finish(ticket: string, signal: AbortSignal): Promise<boolean> {
    const { known, bills } = await call('due_bills', { p_ticket: ticket });
    if (known !== true) return false;
    const stopAt = nowSeconds() + FINISH_SECONDS;
    for (const { id, owner } of bills as { id: string; owner: string }[]) {
      if (nowSeconds() > stopAt) break; // The rest comes with a later ticket.
      await advance({ owner, token: owner, signal }, id, recoverFor(owner)).catch(() => {}); // One broken bill must not stop the others.
    }
    return true;
  }
  return { lookUp, pay, progress, finish };
}
