import { useNavigate, useParams } from 'react-router-dom';
import { toast } from 'sonner';
import { AppButton, Column, CostList, Screen, TopBar } from '@/components/app/ui';
import { RouteLine } from '@/components/app/RouteLine';
import { useTransactionHistory } from '@/hooks/useTransactionHistory';
import { formatMoney, transferMoney, transferState, type TransferRow } from '@/lib/transfer-display';

function headline(row: TransferRow): string {
  const state = transferState(row.status);
  if (state === 'failed') return "This didn't go through";
  if (state === 'checking') return "We're still checking";
  if (row.transaction_type === 'received') return 'You got money';
  if (row.transaction_type === 'sent') return row.recipient_name ? `${row.recipient_name.trim().split(/\s+/)[0]} has your money` : 'Your money arrived';
  return 'Done';
}

const Receipt = () => {
  const { id } = useParams();
  const navigate = useNavigate();
  const { transactions, isLoading, error, retry, fiatRate } = useTransactionHistory();
  const row = transactions.find(candidate => candidate.id === id);

  if (!row) {
    return (
      <Screen>
        <TopBar title="Receipt" onBack={() => navigate('/history')} />
        <Column className="pt-6">
          {isLoading ? <p role="status" className="text-app-muted">Loading your receipt…</p>
            : error ? <div role="alert"><p>We can't show this receipt right now.</p><button type="button" onClick={retry} className="min-h-11 font-semibold text-app-blue underline">Try again</button></div>
            : <p>We couldn't find this transfer in your history.</p>}
        </Column>
      </Screen>
    );
  }

  const state = transferState(row.status);
  const money = transferMoney(row, fiatRate);
  const amount = money ? formatMoney(money.amount, money.currency) : null;
  const when = new Date(row.created_at).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  const number = (row.confirmation_id || row.id.slice(0, 8)).toUpperCase();
  const received = row.transaction_type === 'received';
  const showRoute = (row.transaction_type === 'sent' || received) && state !== 'failed';
  const other = { name: row.recipient_name || (received ? 'Sender' : 'Recipient'), detail: row.recipient_country ?? undefined };
  const you = { name: 'You' };

  const share = async () => {
    const text = [`Alprax receipt ${number}`, headline(row), amount && `${money?.approximate ? 'About ' : ''}${amount}`, when, 'Test money with no real value'].filter(Boolean).join('\n');
    try {
      if (navigator.share) await navigator.share({ title: 'Alprax receipt', text });
      else { await navigator.clipboard.writeText(text); toast.success('Receipt copied'); }
    } catch (reason) {
      if (!(reason instanceof DOMException && reason.name === 'AbortError')) toast.error("The receipt couldn't be shared");
    }
  };

  return (
    <Screen>
      <TopBar title="Receipt" onBack={() => navigate('/history')} />
      <Column className="flex flex-1 flex-col justify-between gap-8 pb-[calc(2rem+env(safe-area-inset-bottom))] pt-4">
        <div className="space-y-7">
          <div>
            <h2 className="break-words text-[26px] font-bold leading-8 tracking-tight">{headline(row)}</h2>
            <p className="mt-1.5 break-words text-[44px] font-bold leading-[54px] tracking-[-0.035em] tabular-nums">{amount ?? 'Amount unavailable'}</p>
            {money?.approximate && <p className="text-sm text-app-muted">About this much at today's rate</p>}
            {state === 'arrived' && <p className="mt-1 font-semibold text-app-success">Arrived</p>}
          </div>
          {showRoute && <RouteLine state={state === 'arrived' ? 'arrived' : 'moving'} from={received ? other : you} to={received ? you : other} />}
          {state === 'checking' && (
            <div role="status" className="rounded-2xl bg-app-warning-soft p-4">
              <p className="font-semibold text-app-warning">Please don't send it again</p>
              <p className="mt-1">We don't know yet whether this transfer finished. Check back here before you try another one.</p>
            </div>
          )}
          <CostList lines={[{ label: 'Date', value: when }, { label: 'Receipt number', value: number }, { label: 'Money', value: 'Test money' }]} />
        </div>
        <div className="space-y-3">
          {state === 'arrived' && <AppButton tone="secondary" onClick={() => void share()}>Share receipt</AppButton>}
          {state === 'checking' && <AppButton tone="secondary" onClick={() => navigate('/help')}>Get help</AppButton>}
          <AppButton onClick={() => navigate('/dashboard')}>{state === 'arrived' ? 'Done' : 'Back to home'}</AppButton>
        </div>
      </Column>
    </Screen>
  );
};

export default Receipt;
