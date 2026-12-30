import { useState } from 'react';
import { ArrowDownToLine, Plus, Send } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '@/contexts/AuthContext';
import { useFavoriteRecipients } from '@/hooks/useFavoriteRecipients';
import { useTransactionHistory } from '@/hooks/useTransactionHistory';
import { useUserAccount } from '@/hooks/useUserAccount';
import { t } from '@/lib/language';
import { eurosEnabled } from '@/services/stellar/euro-config';
import { BillsOnHome } from '../bills/BillsOnHome';
import { LOOKS, lookFor, useMe } from './scenery/looks';
import type { ScenePerson } from './scenery/Scene';
import { TransferList } from './TransferList';
import { AppButton, Avatar, BigMoney, Screen, TextLink } from './ui';

function greeting(hour: number): string {
  if (hour >= 5 && hour < 12) return t('Good morning');
  return hour >= 12 && hour < 18 ? t('Good afternoon') : t('Good evening');
}

/** Someone waves on the other side of the river even before anybody is saved. */
const NOBODY_YET: ScenePerson[] = [{ key: 'a', look: LOOKS[2] }, { key: 'b', look: LOOKS[3] }];

export function HomeScreen({ onSetUp }: { onSetUp: () => void }) {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { account, isLoading, error, refreshAccount } = useUserAccount();
  const { recipients } = useFavoriteRecipients();
  const history = useTransactionHistory();
  const { look } = useMe();
  const [hello] = useState(() => greeting(new Date().getHours()));
  const firstName: unknown = user?.user_metadata?.first_name;
  const people = (recipients ?? []).filter(person => person.user_id === user?.id)
    .sort((a, b) => (b.last_sent_at ?? '').localeCompare(a.last_sent_at ?? '')).slice(0, 3)
    .map(person => ({
      key: person.id, look: lookFor(person.recipient_name), name: person.recipient_name.trim().split(/\s+/)[0],
      onSelect: () => navigate('/send-money', { state: { selectedContact: person } }),
    }));

  return (
    <Screen nav view="home" name={t('Home')} scene={{ people: people.length > 0 ? people : NOBODY_YET }}
      top={<><Link to="/profile" aria-label={t('Your profile')} className="pointer-events-auto rounded-full"><Avatar look={look} /></Link><h1 className="min-w-0 truncate">{hello}{typeof firstName === 'string' && firstName ? `, ${firstName}` : ''}</h1></>}
      hero={isLoading ? <p role="status" className="ax-sub">{t('Loading your balance…')}</p>
        : error ? (
          <div role="alert">
            <p className="ax-lab">{t("We can't show your balance right now.")}</p>
            <AppButton tone="lift" className="mt-4 !w-auto" onClick={() => void refreshAccount()}>{t('Try again')}</AppButton>
          </div>
        ) : !account ? (
          <div>
            <p className="ax-lab">{t("Your account isn't ready to hold money yet.")}</p>
            <AppButton className="mt-4 !w-auto" onClick={onSetUp}>{t('Finish setting up')}</AppButton>
          </div>
        ) : <>
          <div className="flex items-center gap-3">
            <p className="ax-lab">{t('Your money')}</p>
            <Link to="/add-funds" className="ax-chip"><Plus aria-hidden className="h-[18px] w-[18px]" />{t('Add money')}</Link>
          </div>
          <BigMoney amount={account.balance} currency={account.currency} />
          <p className="mt-2 text-[15px] font-medium">{t('Test money with no real value.')}</p>
          <div className="ax-acts">
            <Link to="/send-money" className="ax-btn red sm:!w-auto sm:px-8"><Send aria-hidden className="h-[22px] w-[22px]" />{t('Send')}</Link>
            <Link to="/receive-money" className="ax-btn lift sm:!w-auto sm:px-7"><ArrowDownToLine aria-hidden className="h-[22px] w-[22px]" />{t('Receive')}</Link>
          </div>
        </>}>
      {eurosEnabled && account && <BillsOnHome />}
      <section aria-labelledby="latest">
        <div className="mb-1 flex min-h-11 items-center justify-between">
          <h2 id="latest">{t('Latest')}</h2>
          {history.transactions.length > 0 && <Link to="/history" className="flex min-h-11 items-center font-semibold text-app-link hover:underline">{t('See all')}</Link>}
        </div>
        {history.isLoading ? <p role="status" className="py-3 text-app-muted">{t('Loading your transfers…')}</p>
          : history.error ? <div role="alert" className="py-3"><p>{t("We can't show your transfers right now.")}</p><TextLink onClick={history.retry}>{t('Try again')}</TextLink></div>
          : history.transactions.length === 0 ? <p className="py-3 text-app-muted">{t('Your transfers will show up here.')}</p>
          : <TransferList rows={history.transactions.slice(0, 5)} />}
      </section>
    </Screen>
  );
}
