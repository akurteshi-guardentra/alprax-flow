import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { SavePerson } from '@/components/app/SavePerson';
import { lookFor } from '@/components/app/scenery/looks';
import { AppButton, CostList, Note, Screen, TextLink } from '@/components/app/ui';
import { useMoneyRate } from '@/hooks/useMoneyRate';
import { useTransactionHistory } from '@/hooks/useTransactionHistory';
import { townOf } from '@/lib/land';
import { shareText } from '@/lib/share';
import { formatMoney, transferMoney, transferState, type TransferRow } from '@/lib/transfer-display';
import { countryText } from '@/lib/people-text';
import { dateText, t } from '@/lib/language';

function headline(row: TransferRow): string {
  const state = transferState(row.status);
  if (state === 'failed') return t("This didn't go through");
  if (state === 'checking') return t("We're still checking");
  if (row.transaction_type === 'received') return t('You got money');
  if (row.transaction_type === 'sent') return row.recipient_name && !row.recipient_name.includes('@') ? t('{name} has your money', { name: row.recipient_name.trim().split(/\s+/)[0] }) : t('Your money arrived');
  return t('Done');
}

const Receipt = () => {
  const { id } = useParams();
  const navigate = useNavigate();
  const sentTo: unknown = (useLocation().state as { sentTo?: unknown } | null)?.sentTo;
  const { transactions, isLoading, error, retry, fiatRates } = useTransactionHistory();
  const today = useMoneyRate(fiatRates);
  const row = transactions.find(candidate => candidate.id === id || candidate.stellar_tx_hash === id);

  if (!row) {
    return (
      <Screen title={t('Receipt')} onBack={() => navigate('/history')}>
        {isLoading ? <p role="status">{t('Loading your receipt…')}</p>
          : error ? <div role="alert"><p>{t("We can't show this receipt right now.")}</p><TextLink onClick={retry}>{t('Try again')}</TextLink></div>
          : <p>{t("We couldn't find this transfer in your history.")}</p>}
      </Screen>
    );
  }

  const state = transferState(row.status);
  const money = transferMoney(row, today);
  const amount = money ? formatMoney(money.amount, money.currency) : null;
  const when = dateText(new Date(row.created_at), 'time');
  const number = (row.confirmation_id || row.id.slice(0, 8)).toUpperCase();
  const received = row.transaction_type === 'received';
  const showPeople = row.transaction_type === 'sent' || received;
  const name = row.recipient_name || (received ? t('the sender') : t('the other person'));
  const place = { name, country: countryText(row.recipient_country) ?? '' };
  const who = received ? (place.country ? t('from {name} in {country}', place) : t('from {name}', place)) : place.country ? t('to {name} in {country}', place) : t('to {name}', place);
  // Money you got flies home to you; money still being checked waits halfway.
  const flight = !showPeople ? null : state === 'checking' ? { from: 0, to: 0.45 } : state === 'failed' ? { from: 0, to: 0 } : received ? { from: 1, to: 0 } : { from: 0, to: 1 };

  const share = async () => {
    const text = [t('Alprax receipt {number}', { number }), headline(row), amount && (money?.approximate ? t('About {amount}', { amount }) : amount), when, t('Test money with no real value')].filter(Boolean).join('\n');
    await shareText(t('Alprax receipt'), text, t('Receipt copied'));
  };

  return (
    <Screen sheet view={state === 'arrived' && row.transaction_type === 'sent' ? 'sent' : 'amount'} onBack={() => navigate('/history')} top={<p>{t('Receipt')}</p>} title={headline(row)}
      sub={<>
        <span className="font-bold tabular-nums">{amount ?? t('Amount unavailable')}</span>
        {showPeople && ` ${who}`}
        {money?.approximate && <span className="block text-[15px]">{t("About this much at today's rate")}</span>}
      </>}
      scene={{ flight, other: showPeople ? { look: lookFor(name), town: townOf(row.recipient_country) } : undefined }}>
      {state === 'checking' && <Note role="status" title={t("Please don't send it again")} className="mb-2">{t("We don't know yet whether this transfer finished. Check back here before you try another one.")}</Note>}
      {state === 'failed' && <Note title={t('Before you try again')} className="mb-2">{t('Look at your balance on Home first, to see that your money is there.')}</Note>}
      <CostList lines={[
        ...(state === 'arrived' ? [{ label: t('Status'), value: <span className="text-app-success">{t('Arrived')}</span> }] : []),
        { label: t('Date'), value: when }, { label: t('Receipt number'), value: number }, { label: t('Money'), value: t('Test money') },
      ]} />
      {state === 'arrived' && row.transaction_type === 'sent' && <SavePerson person={sentTo} />}
      <div className="mt-4 flex flex-row-reverse gap-3">
        <AppButton className="!px-3" onClick={() => navigate('/dashboard')}>{state === 'arrived' ? t('Done') : t('Go to Home')}</AppButton>
        {state === 'arrived'
          ? <AppButton className="!px-3" tone="secondary" onClick={() => void share()}>{t('Share receipt')}</AppButton>
          : <AppButton className="!px-3" tone="secondary" onClick={() => navigate('/help')}>{t('Get help')}</AppButton>}
      </div>
    </Screen>
  );
};

export default Receipt;
