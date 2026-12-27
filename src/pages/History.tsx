import { useState } from 'react';
import { Avatar, BigMoney, Screen, TextLink } from '@/components/app/ui';
import { LOOKS, lookFor } from '@/components/app/scenery/looks';
import { TransferList } from '@/components/app/TransferList';
import { useMoneyRate } from '@/hooks/useMoneyRate';
import { useTransactionHistory } from '@/hooks/useTransactionHistory';
import { formatMoney, groupByMonth, sentByPerson } from '@/lib/transfer-display';
import { t } from '@/lib/language';

const filters = [['all', 'All'], ['sent', 'Sent'], ['received', 'Received']] as const;

const History = () => {
  const { transactions, isLoading, error, retry, fiatRates } = useTransactionHistory();
  const today = useMoneyRate(fiatRates);
  const [filter, setFilter] = useState<(typeof filters)[number][0]>('all');
  const rows = filter === 'all' ? transactions : transactions.filter(row => row.transaction_type === filter);
  const newest = isLoading || error ? undefined : groupByMonth(transactions, today)[0];
  const sent = newest ? sentByPerson(newest.rows, today) : null;
  const names = [...new Set((error ? [] : transactions).flatMap(row => row.recipient_name ?? []))].slice(0, 3);
  return (
    <Screen nav view="history" top={sent ? <h1>{t('History')}</h1> : undefined} title={sent ? undefined : t('History')}
      scene={{ people: names.length > 0 ? names.map(name => ({ key: name, look: lookFor(name), name: name.split(/\s+/)[0] })) : [{ key: 'a', look: LOOKS[2] }, { key: 'b', look: LOOKS[3] }] }}
      hero={newest && sent && <>
        <p className="ax-lab">{t('Sent in {month}', { month: newest.label })}</p>
        <BigMoney amount={sent.total} currency={sent.currency} />
        <ul aria-label={t('Sent to')} className="ax-bars ax-desk">
          {sent.people.slice(0, 4).map(({ name, amount }) => (
            <li key={name}>
              <Avatar small name={name} />
              <i style={{ width: `${Math.max(24, (amount / sent.people[0].amount) * 100)}%`, background: `color-mix(in srgb, ${lookFor(name).top} 78%, #3b1a3f)` }}><span className="sr-only">{name} </span>{formatMoney(amount, sent.currency)}</i>
            </li>
          ))}
        </ul>
      </>}>
      <div role="group" aria-label={t('Show')} className="ax-pills mb-4">
        {filters.map(([value, label]) => <button key={value} type="button" aria-pressed={filter === value} onClick={() => setFilter(value)}>{t(label)}</button>)}
      </div>
      {isLoading ? <p role="status" className="text-app-muted">{t('Loading your transfers…')}</p>
        : error ? <div role="alert"><p>{t("We can't show your transfers right now.")}</p><TextLink onClick={retry}>{t('Try again')}</TextLink></div>
        : rows.length === 0 ? <p className="text-app-muted">{filter === 'all' ? t('Your transfers will show up here.') : filter === 'sent' ? t("You haven't sent anything yet.") : t("You haven't received anything yet.")}</p>
        : <div className="space-y-5">
          {groupByMonth(rows, today).map(month => (
            <section key={month.key} aria-label={month.label}>
              <div className="mb-1 flex items-baseline justify-between gap-4">
                <h2 className="first-letter:uppercase">{month.label}</h2>
                {month.sent && <p className="text-sm text-app-muted">{t('Sent {amount}', { amount: month.sent })}</p>}
              </div>
              <TransferList rows={month.rows} today={today} />
            </section>
          ))}
        </div>}
    </Screen>
  );
};

export default History;
