import type { ReactNode } from 'react';
import { ArrowDownLeft, Plus, Send } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '@/contexts/AuthContext';
import { useFavoriteRecipients } from '@/hooks/useFavoriteRecipients';
import { useTransactionHistory } from '@/hooks/useTransactionHistory';
import { useUserAccount } from '@/hooks/useUserAccount';
import { formatMoney } from '@/lib/transfer-display';
import { cn } from '@/lib/utils';
import { AppButton, Avatar, Column, Screen } from './ui';
import { TransferList } from './TransferList';

function HomeAction({ to, label, icon, primary }: { to: string; label: string; icon: ReactNode; primary?: boolean }) {
  return (
    <Link to={to} className="group flex flex-1 flex-col items-center gap-2 rounded-xl text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white">
      <span className={cn('flex h-14 w-14 items-center justify-center rounded-full transition-colors', primary ? 'bg-white text-app-navy group-hover:bg-app-soft' : 'bg-app-raised group-hover:bg-[#243363]')}>{icon}</span>
      {label}
    </Link>
  );
}

export function HomeScreen({ onSetUp }: { onSetUp: () => void }) {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { account, isLoading, error, refreshAccount } = useUserAccount();
  const { recipients } = useFavoriteRecipients();
  const history = useTransactionHistory();
  const firstName = user?.user_metadata?.first_name;
  const people = (recipients ?? []).filter(person => person.user_id === user?.id)
    .sort((a, b) => (b.last_sent_at ?? '').localeCompare(a.last_sent_at ?? '')).slice(0, 4);
  const currencyName = { EUR: 'Your euros', USD: 'Your dollars', GBP: 'Your pounds' }[account?.currency ?? 'EUR'];

  return (
    <Screen nav>
      <section aria-label="Balance" className="-mt-[env(safe-area-inset-top)] bg-app-navy pb-6 pt-[env(safe-area-inset-top)] text-white">
        <Column>
          <h1 className="flex h-14 items-center truncate text-lg font-semibold tracking-tight">{typeof firstName === 'string' && firstName ? `Hello, ${firstName}` : 'Hello'}</h1>
          <div className="min-h-[104px] pt-2">
            {isLoading ? <p role="status" className="text-app-navy-muted">Loading your balance…</p>
              : error ? (
                <div role="alert">
                  <p className="font-semibold">We can't show your balance right now.</p>
                  <button type="button" onClick={() => void refreshAccount()} className="min-h-11 font-semibold text-app-route underline">Try again</button>
                </div>
              ) : !account ? (
                <div className="space-y-3">
                  <p className="text-app-navy-muted">Your account isn't ready to hold money yet.</p>
                  <AppButton tone="white" onClick={onSetUp}>Finish setting up</AppButton>
                </div>
              ) : <>
                <p className="text-sm text-app-navy-muted">{currencyName}</p>
                <p className="break-words text-[44px] font-bold leading-[50px] tracking-[-0.03em] tabular-nums">{formatMoney(account.balance, account.currency)}</p>
                <p className="text-sm text-app-navy-muted">Test money with no real value. <Link to="/wallet" className="underline">Details</Link></p>
              </>}
          </div>
          <nav aria-label="Money actions" className="mt-6 flex">
            <HomeAction primary to="/send-money" label="Send" icon={<Send aria-hidden className="h-6 w-6" />} />
            <HomeAction to="/receive-money" label="Receive" icon={<ArrowDownLeft aria-hidden className="h-6 w-6" />} />
            <HomeAction to="/add-funds" label="Add money" icon={<Plus aria-hidden className="h-6 w-6" />} />
          </nav>
        </Column>
      </section>
      <Column className="space-y-6 pt-6">
        {people.length > 0 && (
          <section aria-labelledby="send-again">
            <h2 id="send-again" className="mb-3.5 text-lg font-semibold tracking-tight">{people.some(person => person.last_sent_at) ? 'Send again' : 'Your people'}</h2>
            <ul className="grid grid-cols-4 gap-1">
              {people.map(person => (
                <li key={person.id}>
                  <button type="button" onClick={() => navigate('/send-money', { state: { selectedContact: person } })}
                    className="flex w-full flex-col items-center gap-1.5 rounded-xl py-1 hover:bg-app-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-app-blue">
                    <Avatar large name={person.recipient_name} />
                    <span className="w-full text-center">
                      <span className="block truncate text-sm font-semibold">{person.recipient_name.trim().split(/\s+/)[0]}</span>
                      <span className="block truncate text-xs font-medium text-app-muted">{person.country}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
        <section aria-labelledby="latest">
          <div className="flex items-center justify-between">
            <h2 id="latest" className="text-lg font-semibold tracking-tight">Latest</h2>
            {history.transactions.length > 0 && <Link to="/history" className="flex min-h-11 items-center text-sm font-semibold text-app-blue hover:underline">See all</Link>}
          </div>
          {history.isLoading ? <p role="status" className="py-3 text-app-muted">Loading your transfers…</p>
            : history.error ? <p role="alert" className="py-3 text-app-muted">We can't show your transfers right now. <button type="button" onClick={history.retry} className="min-h-11 font-semibold text-app-blue underline">Try again</button></p>
            : history.transactions.length === 0 ? <p className="py-3 text-app-muted">Your transfers will show up here.</p>
            : <TransferList rows={history.transactions.slice(0, 3)} eurRate={history.fiatRate} />}
        </section>
      </Column>
    </Screen>
  );
}
