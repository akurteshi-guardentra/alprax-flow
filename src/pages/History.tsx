import { useState } from 'react';
import { Avatar, BigMoney, Screen, TextLink } from '@/components/app/ui';
import { LOOKS, lookFor } from '@/components/app/scenery/looks';
import { TransferList } from '@/components/app/TransferList';
import { useTransactionHistory } from '@/hooks/useTransactionHistory';
import { formatMoney, groupByMonth, isBill, sentByPerson } from '@/lib/transfer-display';
import { t } from '@/lib/language';

const filters = [['all', 'All'], ['sent', 'Sent'], ['received', 'Received'], ['bill', 'Bills']] as const;

const History = () => {
  const { transactions, isLoading, error, retry } = useTransactionHistory();
  const [filter, setFilter] = useState<(typeof filters)[number][0]>('all');
  const rows = filter === 'all' ? transactions : transactions.filter(row => filter === 'bill' ? isBill(row) : row.transaction_type === filter);
  const newest = isLoading || error ? undefined : groupByMonth(transactions)[0];
  const sent = newest ? sentByPerson(newest.rows) : null;
  const names = [...new Set((error ? [] : transactions).flatMap(row => (!isBill(row) && row.recipient_name) || []))].slice(0, 3);
  return (
    <Screen nav view="history" name={t('History')} top={sent ? <h1>{t('History')}</h1> : undefined} title={sent ? undefined : t('History')}
      scene={{ people: names.length > 0 ? names.map(name => ({ key: name, look: lookFor(name), name: name.split(/\s+/)[0] })) : [{ key: 'a', look: LOOKS[2] }, { key: 'b', look: LOOKS[3] }] }}
      hero={newest && sent && <>
        <p className="ax-lab">{t('Sent in {month}', { month: newest.label })}</p>
        <BigMoney amount={sent.total} currency={sent.currency} />
        <ul aria-label={t('Sent to')} className="ax-bars ax-desk">
          {sent.people.slice(0, 4).map(({ name, amount }) => (
            <li key={name}>
              <Avatar small name={name} />
              <i style={{ width: `${Math.max(24, (amount / sent.people[0].amount) * 100)}%`, ...barColours(lookFor(name).top) }}><span className="sr-only">{name} </span>{formatMoney(amount, sent.currency)}</i>
            </li>
          ))}
        </ul>
      </>}>
      <div role="group" aria-label={t('Show')} className="ax-pills mb-4">
        {filters.filter(([value]) => value !== 'bill' || transactions.some(isBill)).map(([value, label]) => <button key={value} type="button" aria-pressed={filter === value} onClick={() => setFilter(value)}>{t(label)}</button>)}
      </div>
      {isLoading ? <p role="status" className="text-app-muted">{t('Loading your transfers…')}</p>
        : error ? <div role="alert"><p>{t("We can't show your transfers right now.")}</p><TextLink onClick={retry}>{t('Try again')}</TextLink></div>
        : rows.length === 0 ? <p className="text-app-muted">{filter === 'all' ? t('Your transfers will show up here.') : filter === 'sent' ? t("You haven't sent anything yet.") : filter === 'bill' ? t("You haven't paid any bills yet.") : t("You haven't received anything yet.")}</p>
        : <div className="space-y-5">
          {groupByMonth(rows).map(month => (
            <section key={month.key} aria-label={month.label}>
              <div className="mb-1 flex items-baseline justify-between gap-4">
                <h2 className="first-letter:uppercase">{month.label}</h2>
                {month.sent && <p className="text-sm text-app-muted">{t('Sent {amount}', { amount: month.sent })}</p>}
              </div>
              <TransferList rows={month.rows} />
            </section>
          ))}
        </div>}
    </Screen>
  );
};

/** White can't be read on the two light shirts, so those get dark letters. */
const barColours = (shirt: string) => ['#e0782f', '#ffb938'].includes(shirt)
  ? { background: shirt, color: '#3b1a3f' } : { background: `color-mix(in srgb, ${shirt} 78%, #3b1a3f)` };

export default History;
