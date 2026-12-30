import { useState, type FormEvent } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { toast } from 'sonner';
import { AppButton, CostList, Note, Screen, TextField } from '@/components/app/ui';
import { useBills } from '@/hooks/useBills';
import { billMonth, billName } from '@/lib/bills';
import type { BillPayment } from '@/lib/read-bills';
import { dateText, t } from '@/lib/language';
import { formatMoney } from '@/lib/transfer-display';
import { shareText } from '@/lib/share';

function headline({ state }: BillPayment): string {
  if (state === 'confirmed') return t('Your bill is paid');
  if (state === 'returned') return t('Your money is back');
  if (state === 'refused') return t('Your money is coming back');
  return state === 'paid' ? t('We have your money') : t("We're still checking");
}

/** Keep the customer number, so next time only the name has to be picked. */
function SaveBill({ onSave }: { onSave: (name: string) => Promise<void> }) {
  const [name, setName] = useState('');
  const [saving, setSaving] = useState(false);
  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (saving || !name.trim()) return;
    setSaving(true);
    try { await onSave(name.trim()); toast.success(t('Saved for next time')); }
    catch { toast.error(t("That couldn't be saved. Please try again.")); setSaving(false); }
  };
  return (
    <form onSubmit={event => void save(event)} className="mt-3">
      <div className="flex items-end gap-3">
        <TextField className="flex-1" label={t('Save it for next time')} placeholder={t("Mum's electricity")} value={name} maxLength={40} autoComplete="off" onChange={event => setName(event.target.value)} />
        <AppButton type="submit" tone="secondary" className="!w-auto !px-5" disabled={saving || !name.trim()}>{saving ? t('Saving…') : t('Save')}</AppButton>
      </div>
    </form>
  );
}

const BillReceipt = () => {
  const { id } = useParams();
  const navigate = useNavigate();
  const { bills, failed, refresh, save } = useBills();
  const payment = bills?.payments.find(candidate => candidate.id === id);
  // Opened from a link, there is nothing to go back to.
  const back = () => ((window.history.state as { idx?: number } | null)?.idx ? navigate(-1) : navigate('/bills'));

  if (!payment) {
    return (
      <Screen title={t('Receipt')} onBack={back}>
        {failed ? <><p role="alert">{t("We can't show this receipt right now.")}</p><AppButton className="mt-4" onClick={() => void refresh()}>{t('Try again')}</AppButton></>
          : !bills ? <p role="status">{t('Loading your receipt…')}</p> : <p>{t("We couldn't find this bill.")}</p>}
      </Screen>
    );
  }
  const { state, kind, name, holder, code, period, cents, at, receipt } = payment;
  const amount = formatMoney(cents / 100, 'EUR'), when = dateText(new Date(at), 'time'), done = state === 'confirmed';
  const share = () => shareText(t('Alprax receipt'), [headline(payment), `${billName(kind)}, ${billMonth(period)}`, amount, when, receipt, t('Test money with no real value')].filter(Boolean).join('\n'), t('Receipt copied'));
  return (
    <Screen name={t('Receipt')} top={<p>{t('Receipt')}</p>} onBack={back} title={headline(payment)} sub={<><span className="font-bold tabular-nums">{amount}</span> {name ?? billName(kind)}</>}>
      {state === 'paying' && <Note role="status" title={t("Please don't pay it again")} className="mb-2">{t("We don't know yet whether your payment finished. This page looks again by itself.")}</Note>}
      {state === 'paid' && <Note role="status" title={t('Waiting for the company')} className="mb-2">{t("It hasn't confirmed your payment yet. We tell you as soon as it does.")}</Note>}
      {state === 'refused' && <Note role="status" title={t("The company didn't take the payment")} className="mb-2">{t('We are sending your money back. This takes a few minutes at most.')}</Note>}
      {state === 'returned' && <Note title={t("The company didn't take the payment")} className="mb-2">{t('The whole amount is back in your account. The bill is still open.')}</Note>}
      <div className="ax-rest">
        <CostList lines={[
          { label: t('Customer'), value: `${holder}, ${code}` },
          { label: t('For'), value: billMonth(period) }, { label: t('Date'), value: when }, ...(receipt ? [{ label: t('Receipt number'), value: receipt }] : []),
        ]} />
      </div>
      {name === null && done && <SaveBill onSave={name => save(payment.id, name)} />}
      <div className="ax-rest mt-4 flex flex-row-reverse gap-3">
        <AppButton className="!px-3" onClick={() => navigate('/bills')}>{t('Done')}</AppButton>
        {done ? <AppButton className="!px-3" tone="secondary" onClick={() => void share()}>{t('Share receipt')}</AppButton>
          : <AppButton className="!px-3" tone="secondary" onClick={() => navigate('/help')}>{t('Get help')}</AppButton>}
      </div>
    </Screen>
  );
};

export default BillReceipt;
