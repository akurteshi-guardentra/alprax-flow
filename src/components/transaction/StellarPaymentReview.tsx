import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { StrKey } from 'stellar-sdk';
import { useAuth } from '@/contexts/AuthContext';
import { EnhancedStellarTransaction } from '@/services/stellar/enhanced-transaction';

/** Review-only until end-to-end send acceptance. No signing dependency. */
export function StellarPaymentReview({ source }: { source: string }) {
  const { user, loading } = useAuth();
  const owner = loading ? null : user?.id;
  const scope = useMemo(() => ({ owner, source }), [owner, source]);
  const active = useRef<typeof scope | null>(null);
  const generation = useRef(0);
  const inFlight = useRef<number | null>(null);
  const [draft, setDraft] = useState({ scope, destination: '', amount: '' });
  const [review, setReview] = useState<{ scope: typeof scope; destination: string; amount: string; fee: string; total: string } | null>(null);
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
      setReview({ scope, destination: visible.destination, amount: visible.amount, fee: fee.maxFeeXlm,
        total: `${total / 10000000n}.${String(total % 10000000n).padStart(7, '0')}` });
      setNotice(null);
    } catch {
      if (active.current === scope && generation.current === version) setNotice({ scope, text: 'Check the recipient and amount, or try again if the fee is unavailable.' });
    } finally { if (inFlight.current === version) inFlight.current = null; }
  };
  if (!owner) return null;
  return <section aria-label="Review test payment" className="space-y-3 rounded-2xl border border-slate-700 p-4">
    <h2 className="font-semibold">Review a test payment</h2>
    <label className="block">Recipient address<input value={visible.destination} onChange={e => edit('destination', e.target.value)} className="mt-1 block w-full rounded bg-slate-900 p-3" autoComplete="off" spellCheck={false} /></label>
    <label className="block">Amount in test XLM<input value={visible.amount} onChange={e => edit('amount', e.target.value)} className="mt-1 block w-full rounded bg-slate-900 p-3" inputMode="decimal" /></label>
    <button type="button" disabled={notice?.scope === scope && notice.text === 'Checking testnet fee…'} onClick={() => void prepare()} className="min-h-11 rounded border px-4">Review fee and total</button>
    {notice?.scope === scope && <p role="status">{notice.text}</p>}
    {review?.scope === scope && <div aria-label="Payment summary" className="space-y-2 break-all">
      <p>Recipient: {review.destination}</p><p>Amount: {review.amount} XLM</p>
      <p>Maximum network fee: {review.fee} XLM</p><p>Maximum total: {review.total} XLM</p>
      <p>Stellar testnet only. This preview does not send a payment.</p>
    </div>}
  </section>;
}
