import { useState } from 'react';
import { ChevronRight, ShieldAlert } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { Actions, AppButton, Line, Note, RoundIcon, Screen, TextField, TextLink } from '@/components/app/ui';
import { ControlsIcon, PaymentControls, usePaymentControls } from '@/components/app/PaymentControls';
import { usePaymentAlerts, useReviewAccess, type AlertRule, type PaymentAlert } from '@/hooks/usePaymentReview';
import { dateText, t, type Text } from '@/lib/language';
import { formatMoney } from '@/lib/transfer-display';
import NotFound from './NotFound';

const rules: Record<AlertRule, Text> = {
  large_payment: 'A large payment',
  just_below: 'Several payments just below a large one',
  many_payments: 'Many payments in a short time',
  many_recipients: 'Paid many different people',
  high_total: 'A high total over the last weeks',
  pass_through: 'Got money and sent it straight on',
  many_senders: 'Paid by many different people',
};
const states: Record<PaymentAlert['state'], Text> = { open: 'Needs a decision', paused: 'Sending is paused', fine: 'Closed as fine' };
const paymentStates: Record<PaymentAlert['payments'][number]['state'], Text> = { reserved: 'Still open', confirmed: 'Arrived', failed: 'Not sent', expired: 'Not sent' };
const who = (alert: PaymentAlert) => alert.name || alert.email || t('A closed account');

/** For the few people who review payments. Everyone else sees a page that doesn't exist. */
const PaymentReview = () => {
  const navigate = useNavigate();
  const { access, failed: accessFailed } = useReviewAccess();
  const { alerts, failed, retry, decide } = usePaymentAlerts(access === 'ok');
  const [chosen, setChosen] = useState<string | null>(null);
  const { controls } = usePaymentControls(access === 'ok');
  const [controlling, setControlling] = useState(false);
  const alert = alerts?.find(({ id }) => id === chosen);

  if (access === 'none') return <NotFound />;
  if (controlling && access === 'ok') return <PaymentControls onBack={() => setControlling(false)} />;
  if (alert) return <Details key={alert.id} alert={alert} onBack={() => setChosen(null)} decide={decide} />;
  return (
    <Screen nav wide title={t('Payments to check')} sub={t('Only reviewers can see this page.')} onBack={() => navigate('/profile')}>
      {access === 'ok' && (
        <button type="button" className="ax-row mb-3" onClick={() => setControlling(true)}>
          <Line lead={<ControlsIcon />} title={t('Limits and emergency stop')}
            detail={!controls ? undefined : controls.open ? t('Sending is on') : t('Sending is stopped for everyone')} end={<ChevronRight aria-hidden className="h-5 w-5 text-app-muted" />} />
        </button>
      )}
      {access === 'code_needed' ? (
        <Note role="status" title={t('Sign in with a code')}>
          {t('Reviewers need a code from an authenticator app.')}{' '}<TextLink onClick={() => navigate('/setup-2fa')}>{t('Set it up')}</TextLink>
        </Note>
      ) : accessFailed || failed ? (
        <Note role="alert" title={t("We can't show the payments right now")}><TextLink onClick={() => void retry()}>{t('Try again')}</TextLink></Note>
      ) : !alerts ? <p role="status">{t('Loading…')}</p>
        : alerts.length === 0 ? <p role="status">{t('Nothing to check. New signs appear here by themselves.')}</p>
        : <ul>{alerts.map(item => (
          <li key={item.id}>
            <button type="button" className="ax-row" onClick={() => setChosen(item.id)}>
              <Line lead={<RoundIcon icon={ShieldAlert} done={item.state === 'fine'} />} title={t(rules[item.rule])}
                detail={`${who(item)} · ${dateText(new Date(item.last_at), 'time')} · ${t(states[item.state])}`} end={<ChevronRight aria-hidden className="h-5 w-5 text-app-muted" />} />
            </button>
          </li>
        ))}</ul>}
    </Screen>
  );
};

function Details({ alert, onBack, decide }: { alert: PaymentAlert; onBack: () => void; decide: ReturnType<typeof usePaymentAlerts>['decide'] }) {
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState(false);
  const save = async (decision: 'fine' | 'pause') => {
    setSaving(true);
    setProblem(false);
    try { await decide(alert.id, decision, note.trim()); setNote(''); } catch { setProblem(true); }
    setSaving(false);
  };
  const ready = !!note.trim() && !saving;
  return (
    <Screen nav wide title={t(rules[alert.rule])} sub={who(alert)} onBack={onBack}>
      <p role="status" className="font-bold">{t(states[alert.state])}</p>
      <p className="text-app-muted">{alert.name && alert.email ? `${alert.email} · ` : ''}{t('Payments that match: {count}', { count: alert.hits })}</p>
      <h2 className="mb-1 mt-5">{t('Their latest payments')}</h2>
      <ul>{alert.payments.map((payment, index) => (
        <li key={index} className="flex items-center gap-3.5 py-2">
          <Line lead={null} title={payment.out ? t('To {name}', { name: payment.other }) : t('From {name}', { name: payment.other })}
            detail={`${dateText(new Date(payment.at), 'time')} · ${t(paymentStates[payment.state])}`} end={<b>{formatMoney(payment.cents / 100, 'EUR')}</b>} />
        </li>
      ))}</ul>
      {alert.decisions.length > 0 && <>
        <h2 className="mb-1 mt-5">{t('Decisions')}</h2>
        <ul>{alert.decisions.map((decision, index) => (
          <li key={index} className="flex items-center gap-3.5 py-2">
            <Line lead={null} title={decision.decision === 'pause' ? t('Sending paused') : t('Found fine')} detail={`${decision.note} · ${decision.by ?? ''} · ${dateText(new Date(decision.at), 'time')}`} />
          </li>
        ))}</ul>
      </>}
      {alert.mine ? <Note className="mt-5">{t('This is about your own payments, so someone else must decide.')}</Note> : alert.state !== 'fine' && <>
        <Note className="mb-4 mt-5" title={t("Don't tell this person")}>{t('In many countries the law forbids telling someone that their payments are being reviewed.')}</Note>
        <TextField label={t('Why do you decide this?')} hint={t('This is kept with the decision.')} maxLength={500} value={note} onChange={event => setNote(event.target.value)} />
        {problem && <Note role="alert" className="mt-3" title={t("That didn't work")}>{t('Your decision was not saved. Please try again.')}</Note>}
        <Actions>
          <AppButton disabled={!ready} onClick={() => void save('fine')}>{alert.state === 'paused' ? t('Let them send again') : t('This is fine')}</AppButton>
          {alert.state === 'open' && <AppButton tone="secondary" disabled={!ready} onClick={() => void save('pause')}>{t('Pause their sending')}</AppButton>}
        </Actions>
      </>}
    </Screen>
  );
}

export default PaymentReview;
