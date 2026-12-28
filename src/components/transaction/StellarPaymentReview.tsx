import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { StrKey } from '@stellar/stellar-sdk';
import { useAuth } from '@/contexts/AuthContext';
import { EnhancedStellarTransaction } from '@/services/stellar/enhanced-transaction';
import { createReviewedPayment } from '@/services/stellar/reviewed-payment';
import { sendTestPayment, testPaymentsEnabled } from '@/services/stellar/test-payments';

type SubmitPayment = Parameters<typeof createReviewedPayment<unknown>>[2];
type Outcome = Awaited<ReturnType<typeof sendTestPayment>>;

const sendOnTestnet: SubmitPayment | undefined = testPaymentsEnabled
  ? (request, assertCurrentReview) => sendTestPayment(request, assertCurrentReview, new AbortController().signal)
  : undefined;

function outcomeText(outcome: unknown): string {
  const { status, previous, open, hash, ledger } = (outcome ?? {}) as Partial<{ status: Outcome['status']; previous: boolean; open: boolean; hash: string; ledger: number }>;
  if (status === 'not-sent') return 'Nothing was sent. Check your balance and the recipient, then review the payment again.';
  if (previous && open) return 'An earlier payment is still being checked, so this one was not sent. Try again in about 6 minutes.';
  if (previous && status && status !== 'unresolved') return 'An earlier payment was still open and is now settled. This payment was not sent. Review it again to send it.';
  if (status === 'confirmed') return `Payment confirmed in ledger ${ledger}. Transaction: ${hash}`;
  if (status === 'failed') return 'The network rejected this payment. The amount was not sent.';
  if (status === 'expired' || status === 'absent') return 'This payment was not sent. You can review it again.';
  return 'Check payment status before starting another payment.';
}

/** Sends only on the dev site (see test-payments.ts). Every other build is a preview. */
export function StellarPaymentReview({ source, submitPayment = sendOnTestnet }: { source: string; submitPayment?: SubmitPayment }) {
  const { user, loading } = useAuth();
  const owner = loading ? null : user?.id;
  const scope = useMemo(() => ({ owner, source, submitPayment }), [owner, source, submitPayment]);
  const active = useRef<typeof scope | null>(null);
  const generation = useRef(0);
  const inFlight = useRef<number | null>(null);
  const [draft, setDraft] = useState({ scope, destination: '', amount: '' });
  const [review, setReview] = useState<{ scope: typeof scope; handoff: ReturnType<typeof createReviewedPayment<unknown>>; version: number; fee: string; total: string } | null>(null);
  const [usedReview, setUsedReview] = useState<typeof review>(null);
  const consumedReview = useRef<typeof review>(null);
  const [notice, setNotice] = useState<{ scope: typeof scope; text: string } | null>(null);
  useLayoutEffect(() => { generation.current++; active.current = scope; return () => { active.current = null; }; }, [scope]);
  const visible = draft.scope === scope ? draft : { scope, destination: '', amount: '' };
  const edit = (field: 'destination' | 'amount', value: string) => {
    generation.current++; setReview(null); setNotice(null); setDraft({ ...visible, [field]: value });
  };
  const prepare = async () => {
    if (!owner || active.current !== scope || inFlight.current === generation.current) return;
    const version = ++generation.current;
    inFlight.current = version;
    setReview(null);
    try {
      if (!StrKey.isValidEd25519PublicKey(visible.destination) || visible.amount.length > 20
        || !/^(0|[1-9]\d*)(\.\d{1,7})?$/.test(visible.amount)) throw new Error('Invalid payment');
      const [whole, fraction = ''] = visible.amount.split('.');
      const stroops = BigInt(whole) * 10000000n + BigInt(fraction.padEnd(7, '0'));
      if (stroops <= 0n || stroops > 9223372036854775807n) throw new Error('Invalid amount');
      setNotice({ scope, text: 'Checking testnet fee…' });
      const fee = await new EnhancedStellarTransaction().getFeeQuote();
      if (active.current !== scope || generation.current !== version) return;
      const total = stroops + BigInt(fee.maxFeeStroops);
      const assertCurrentReview = () => {
        if (active.current !== scope || generation.current !== version) throw new Error('Payment review changed');
      };
      const handoff = createReviewedPayment({ ownerId: owner, source, destination: visible.destination,
        amount: visible.amount, maxFeeStroops: fee.maxFeeStroops }, assertCurrentReview,
      submitPayment ?? (async () => { throw new Error('Submission unavailable'); }));
      setReview({ scope, handoff, version, fee: fee.maxFeeXlm,
        total: `${total / 10000000n}.${String(total % 10000000n).padStart(7, '0')}` });
      setNotice(null);
    } catch {
      if (active.current === scope && generation.current === version) setNotice({ scope, text: 'Check the recipient and amount, or try again if the fee is unavailable.' });
    } finally { if (inFlight.current === version) inFlight.current = null; }
  };
  const confirm = async () => {
    if (!submitPayment || !review || review.scope !== scope || consumedReview.current === review) return;
    const selected = review;
    consumedReview.current = selected;
    setUsedReview(selected);
    setNotice({ scope, text: 'Processing test payment. Do not retry.' });
    let outcome: unknown;
    try { outcome = await selected.handoff.confirm(); } catch { /* Recovery determines outcome, not this UI callback. */ }
    if (active.current === scope && generation.current === selected.version) {
      setNotice({ scope, text: outcomeText(outcome) });
    }
  };
  if (!owner) return null;
  return <section aria-label="Review test payment" className="space-y-3 rounded-2xl border border-slate-700 p-4">
    <h2 className="font-semibold">Review a test payment</h2>
    <label className="block">Recipient address<input value={visible.destination} onChange={e => edit('destination', e.target.value)} className="mt-1 block w-full rounded bg-slate-900 p-3" autoComplete="off" spellCheck={false} /></label>
    <label className="block">Amount in test XLM<input value={visible.amount} onChange={e => edit('amount', e.target.value)} className="mt-1 block w-full rounded bg-slate-900 p-3" inputMode="decimal" /></label>
    <button type="button" disabled={notice?.scope === scope && notice.text === 'Checking testnet fee…'} onClick={() => void prepare()} className="min-h-11 rounded border px-4">Review fee and total</button>
    {notice?.scope === scope && <p role="status" className="break-words">{notice.text}</p>}
    {review?.scope === scope && <div aria-label="Payment summary" className="space-y-2 break-all">
      <p>Recipient: {review.handoff.request.destination}</p><p>Amount: {review.handoff.request.amount} XLM</p>
      <p>Maximum network fee: {review.fee} XLM</p><p>Maximum total: {review.total} XLM</p>
      {submitPayment ? <button type="button" disabled={usedReview === review} onClick={() => void confirm()} className="min-h-11 rounded border px-4">Confirm test payment</button>
        : <p>Stellar testnet only. This preview does not send a payment.</p>}
    </div>}
  </section>;
}
