import { useState, type FormEvent } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { reloadOnce } from '@/app-pages';
import { CheckAndSend } from '@/components/app/CheckAndSend';
import { SendingNotice } from '@/components/app/SendingBlock';
import { Actions, AppButton, Note, Screen, TextField } from '@/components/app/ui';
import { useBills } from '@/hooks/useBills';
import { billDay, billMonth, billName, isBillKind, isOverdue } from '@/lib/bills';
import { dateText, t } from '@/lib/language';
import { isExampleNumber } from '@/services/stellar/bill-collector';
import type { FoundBill } from '@/services/stellar/euro-client';

function whyNot(reason: string): { title: string; text: string } {
  if (reason === 'unknown') return { title: t("We can't find this number"), text: t('Only example numbers work in this test. They start with 123.') };
  if (reason === 'nothing-due') return { title: t('Nothing to pay'), text: t('There is no open bill for this number.') };
  if (reason === 'already-paid') return { title: t('This bill is already paid'), text: t('There is nothing more to do.') };
  if (reason === 'too-many') return { title: t("That's enough for today"), text: t('You looked up many bills. Please try again tomorrow.') };
  if (reason === 'not-here') return { title: t("You can't pay this bill here"), text: t('Bills are shown only for some countries.') };
  return { title: t("We can't look this up right now"), text: t('Please try again in a moment.') };
}

/** Two steps: the customer number, then the bill itself and one slide to pay it. */
const PayBill = () => {
  const { company = '' } = useParams();
  const navigate = useNavigate();
  const given: unknown = (useLocation().state as { code?: unknown } | null)?.code;
  const { ownerId, bills, failed, refresh } = useBills();
  const [code, setCode] = useState(typeof given === 'string' ? given : '');
  const [bill, setBill] = useState<FoundBill | null>(null);
  const [looking, setLooking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const kind = bills?.companies.find(({ id }) => id === company)?.kind;
  const back = () => navigate('/bills');

  if (!kind || !isBillKind(kind)) {
    return (
      <Screen title={t('Pay a bill')} onBack={back}>
        {failed ? <><p role="alert">{t("We can't show your bills right now.")}</p><Actions><AppButton onClick={() => void refresh()}>{t('Try again')}</AppButton></Actions></>
          : !bills ? <p role="status">{t('Loading your bills…')}</p> : <Note role="status" title={whyNot('not-here').title}>{whyNot('not-here').text}</Note>}
      </Screen>
    );
  }
  if (bill) {
    const day = dateText(billDay(bill.due), 'day');
    return <CheckAndSend cents={bill.cents} onBack={() => setBill(null)} bill={{ id: bill.id, name: billName(kind), country: company.slice(0, 2).toUpperCase(), lines: [
      { label: t('Customer'), value: `${bill.holder}, ${bill.code}` }, { label: t('For'), value: billMonth(bill.period) },
      { label: t('Pay by'), value: isOverdue(bill.due) ? <span className="text-app-link">{t('{day}, overdue', { day })}</span> : day },
    ] }} />;
  }

  const lookUp = async (event: FormEvent) => {
    event.preventDefault();
    if (looking || !ownerId || !code.trim()) return;
    // A real number should not even leave this device.
    if (!isExampleNumber(code)) { setProblem('unknown'); return; }
    setLooking(true);
    setProblem(null);
    try {
      const { browserEuros } = await import('@/services/stellar/euro-client').catch(reloadOnce);
      const answer = await browserEuros().lookUpBill(ownerId, company, code.trim());
      if (answer.kind === 'found') setBill(answer.bill); else setProblem(answer.reason);
    } catch { setProblem('unavailable'); }
    finally { setLooking(false); }
  };
  const why = problem === null ? null : whyNot(problem);
  return (
    <Screen title={billName(kind)} sub={t('Test company')} top={<p>{t('Step 1 of 2')}</p>} onBack={back}>
      <form onSubmit={event => void lookUp(event)}>
        <SendingNotice />
        <TextField label={t('Customer number')} hint={problem ? undefined : t('This is a test: use 12345, or another number that starts with 123.')} value={code} onChange={event => { setCode(event.target.value); setProblem(null); }}
          autoComplete="off" autoCapitalize="characters" spellCheck={false} maxLength={20} required />
        {why && <Note role="alert" className="mt-4" title={why.title}>{why.text}</Note>}
        <Actions><AppButton type="submit" disabled={looking || !code.trim()}>{looking ? t('Looking it up…') : t('Show the bill')}</AppButton></Actions>
      </form>
    </Screen>
  );
};

export default PayBill;
