import { useState } from 'react';
import { Column, Screen } from '@/components/app/ui';
import { TransferList } from '@/components/app/TransferList';
import { useTransactionHistory } from '@/hooks/useTransactionHistory';
import { groupByMonth } from '@/lib/transfer-display';
import { cn } from '@/lib/utils';

const filters = [['all', 'All'], ['sent', 'Sent'], ['received', 'Received']] as const;

const History = () => {
  const { transactions, isLoading, error, retry, fiatRate } = useTransactionHistory();
  const [filter, setFilter] = useState<(typeof filters)[number][0]>('all');
  const rows = filter === 'all' ? transactions : transactions.filter(row => row.transaction_type === filter);
  return (
    <Screen nav>
      <Column className="pt-5">
        <h1 className="text-[26px] font-bold tracking-tight">History</h1>
        <div role="group" aria-label="Show" className="my-5 flex gap-2">
          {filters.map(([value, label]) => (
            <button key={value} type="button" aria-pressed={filter === value} onClick={() => setFilter(value)}
              className={cn('min-h-11 rounded-full px-4 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-app-blue focus-visible:ring-offset-2',
                filter === value ? 'bg-app-blue text-white' : 'bg-app-surface hover:bg-app-soft')}>{label}</button>
          ))}
        </div>
        {isLoading ? <p role="status" className="text-app-muted">Loading your transfers…</p>
          : error ? <div role="alert"><p>We can't show your transfers right now.</p><button type="button" onClick={retry} className="min-h-11 font-semibold text-app-blue underline">Try again</button></div>
          : rows.length === 0 ? <p className="text-app-muted">{filter === 'all' ? 'Your transfers will show up here.' : filter === 'sent' ? "You haven't sent anything yet." : "You haven't received anything yet."}</p>
          : <div className="space-y-5">
            {groupByMonth(rows, fiatRate).map(month => (
              <section key={month.key} aria-label={month.label}>
                <div className="mb-1 flex items-baseline justify-between gap-4">
                  <h2 className="text-lg font-semibold tracking-tight">{month.label}</h2>
                  {month.sent && <p className="text-sm text-app-muted">Sent {month.sent}</p>}
                </div>
                <TransferList rows={month.rows} eurRate={fiatRate} />
              </section>
            ))}
          </div>}
      </Column>
    </Screen>
  );
};

export default History;
