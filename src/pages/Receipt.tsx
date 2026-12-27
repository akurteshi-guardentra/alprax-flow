import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { SavePerson } from '@/components/app/SavePerson';
import { lookFor } from '@/components/app/scenery/looks';
import { AppButton, CostList, Note, Screen, TextLink } from '@/components/app/ui';
import { useMoneyRate } from '@/hooks/useMoneyRate';
import { useTransactionHistory } from '@/hooks/useTransactionHistory';
import { townOf } from '@/lib/land';
import { shareText } from '@/lib/share';
import { formatMoney, transferMoney, transferState, type TransferRow } from '@/lib/transfer-display';

function headline(row: TransferRow): string {
  const state = transferState(row.status);
  if (state === 'failed') return "This didn't go through";
  if (state === 'checking') return "We're still checking";
  if (row.transaction_type === 'received') return 'You got money';
  if (row.transaction_type === 'sent') return row.recipient_name && !row.recipient_name.includes('@') ? `${row.recipient_name.trim().split(/\s+/)[0]} has your money` : 'Your money arrived';
  return 'Done';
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
      <Screen title="Receipt" onBack={() => navigate('/history')}>
        {isLoading ? <p role="status">Loading your receipt…</p>
          : error ? <div role="alert"><p>We can't show this receipt right now.</p><TextLink onClick={retry}>Try again</TextLink></div>
          : <p>We couldn't find this transfer in your history.</p>}
      </Screen>
    );
  }

  const state = transferState(row.status);
  const money = transferMoney(row, today);
  const amount = money ? formatMoney(money.amount, money.currency) : null;
  const when = new Date(row.created_at).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  const number = (row.confirmation_id || row.id.slice(0, 8)).toUpperCase();
  const received = row.transaction_type === 'received';
  const showPeople = row.transaction_type === 'sent' || received;
  const name = row.recipient_name || (received ? 'the sender' : 'the other person');
  const where = row.recipient_country ? ` in ${row.recipient_country}` : '';
  // Money you got flies home to you; money still being checked waits halfway.
  const flight = !showPeople ? null : state === 'checking' ? { from: 0, to: 0.45 } : state === 'failed' ? { from: 0, to: 0 } : received ? { from: 1, to: 0 } : { from: 0, to: 1 };

  const share = async () => {
    const text = [`Alprax receipt ${number}`, headline(row), amount && `${money?.approximate ? 'About ' : ''}${amount}`, when, 'Test money with no real value'].filter(Boolean).join('\n');
    await shareText('Alprax receipt', text, 'Receipt copied');
  };

  return (
    <Screen sheet view={state === 'arrived' && row.transaction_type === 'sent' ? 'sent' : 'amount'} onBack={() => navigate('/history')} top={<p>Receipt</p>} title={headline(row)}
      sub={<>
        <span className="font-bold tabular-nums">{amount ?? 'Amount unavailable'}</span>
        {showPeople && ` ${received ? 'from' : 'to'} ${name}${where}`}
        {money?.approximate && <span className="block text-[15px]">About this much at today's rate</span>}
      </>}
      scene={{ flight, other: showPeople ? { look: lookFor(name), town: townOf(row.recipient_country) } : undefined }}>
      {state === 'checking' && <Note role="status" title="Please don't send it again" className="mb-2">We don't know yet whether this transfer finished. Check back here before you try another one.</Note>}
      {state === 'failed' && <Note title="Before you try again" className="mb-2">Look at your balance on Home first, to see that your money is there.</Note>}
      <CostList lines={[
        ...(state === 'arrived' ? [{ label: 'Status', value: <span className="text-app-success">Arrived</span> }] : []),
        { label: 'Date', value: when }, { label: 'Receipt number', value: number }, { label: 'Money', value: 'Test money' },
      ]} />
      {state === 'arrived' && row.transaction_type === 'sent' && <SavePerson person={sentTo} />}
      <div className="mt-4 flex flex-row-reverse gap-3">
        <AppButton className="!px-3" onClick={() => navigate('/dashboard')}>{state === 'arrived' ? 'Done' : 'Go to Home'}</AppButton>
        {state === 'arrived'
          ? <AppButton className="!px-3" tone="secondary" onClick={() => void share()}>Share receipt</AppButton>
          : <AppButton className="!px-3" tone="secondary" onClick={() => navigate('/help')}>Get help</AppButton>}
      </div>
    </Screen>
  );
};

export default Receipt;
