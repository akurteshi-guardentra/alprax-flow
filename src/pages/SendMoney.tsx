import { useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { ChevronDown, ChevronRight, Landmark, Search, Smartphone, Wallet } from 'lucide-react';
import { toast } from 'sonner';
import { AppButton, Avatar, Column, CostList, Screen, TopBar } from '@/components/app/ui';
import { RouteLine } from '@/components/app/RouteLine';
import { useAuth } from '@/contexts/AuthContext';
import { useFavoriteRecipients } from '@/hooks/useFavoriteRecipients';
import { useUserAccount } from '@/hooks/useUserAccount';
import { formatMoney } from '@/lib/transfer-display';
import { cn } from '@/lib/utils';
import { SomeoneNew } from '@/components/app/SomeoneNew';
import { payLinkEmail } from '@/lib/pay-link';

type SendCurrency = 'EUR' | 'USD';
type Recipient = { name: string; detail?: string };
const quickAmounts = [50, 100, 200, 500];
const waysToArrive = [
  { name: 'Alprax balance', detail: 'Straight to their Alprax account', icon: Smartphone, available: true },
  { name: 'Bank account', detail: 'Not available yet', icon: Landmark, available: false },
  { name: 'Cash pickup', detail: 'Not available yet', icon: Wallet, available: false },
];

/** Whole cents from what was typed, or 0 while it isn't a usable amount. */
function toCents(text: string): number {
  if (!/^\d{1,7}(\.\d{0,2})?$/.test(text)) return 0;
  const [whole, fraction = ''] = text.split('.');
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
}

function PersonStep({ onBack, onSelect, onNew }: { onBack: () => void; onSelect: (id: string) => void; onNew: () => void }) {
  const { user } = useAuth();
  const { recipients, isLoading, recipientsError, refetchRecipients } = useFavoriteRecipients();
  const [search, setSearch] = useState('');
  const people = recipientsError ? [] : (recipients ?? []).filter(person => person.user_id === user?.id);
  const visible = people.filter(person => person.recipient_name.toLowerCase().includes(search.trim().toLowerCase()));
  return (
    <Screen>
      <TopBar title="Send money" onBack={onBack} />
      <Column className="flex flex-1 flex-col gap-6 pb-[calc(2rem+env(safe-area-inset-bottom))] pt-2">
        {people.length > 0 && (
          <div className="relative">
            <Search aria-hidden className="absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-app-muted" />
            <input type="search" aria-label="Search your saved people" placeholder="Search your saved people" value={search} onChange={event => setSearch(event.target.value)}
              className="h-[52px] w-full rounded-xl border border-app-control bg-white pl-12 pr-4 text-base placeholder:text-app-muted focus:border-app-blue focus:outline-none focus:ring-2 focus:ring-app-blue/30" />
          </div>
        )}
        <section aria-labelledby="who" className="flex-1">
          <h2 id="who" className="mb-1 text-lg font-semibold tracking-tight">Who is it for?</h2>
          {isLoading ? <p role="status" className="py-3 text-app-muted">Loading your people…</p>
            : recipientsError ? <div role="alert" className="py-3"><p>We can't show your saved people right now.</p><button type="button" onClick={() => void refetchRecipients()} className="min-h-11 font-semibold text-app-blue underline">Try again</button></div>
            : people.length === 0 ? <p className="py-3 text-app-muted">You have no saved people yet.</p>
            : visible.length === 0 ? <p role="status" className="py-3 text-app-muted">Nobody saved matches “{search.trim()}”.</p>
            : <ul>{visible.map(person => (
              <li key={person.id}>
                <button type="button" onClick={() => onSelect(person.id)} className="-mx-2 flex w-[calc(100%+1rem)] items-center gap-3 rounded-xl px-2 py-2.5 text-left hover:bg-app-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-app-blue">
                  <Avatar name={person.recipient_name} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold">{person.recipient_name}</span>
                    <span className="block truncate text-sm text-app-muted">{person.country}</span>
                  </span>
                  <ChevronRight aria-hidden className="h-5 w-5 text-app-muted" />
                </button>
              </li>
            ))}</ul>}
        </section>
        <AppButton tone="secondary" onClick={onNew}>Send to someone new</AppButton>
      </Column>
    </Screen>
  );
}

function AmountStep({ person, amount, currency, onAmount, onCurrency, onBack, onContinue }: {
  person: Recipient; amount: string; currency: SendCurrency;
  onAmount: (value: string) => void; onCurrency: (value: SendCurrency) => void; onBack: () => void; onContinue: () => void;
}) {
  const { account } = useUserAccount();
  const cents = toCents(amount);
  const balance = account?.currency === currency ? account.balance : null;
  const tooMuch = balance !== null && cents > Math.round(balance * 100);
  const change = (value: string) => {
    const next = value.replace(',', '.').replace(/^0+(?=\d)/, '');
    if (next === '' || /^\d{1,7}(\.\d{0,2})?$/.test(next)) onAmount(next);
  };
  return (
    <Screen>
      <TopBar title="Send money" onBack={onBack} />
      <Column className="flex flex-1 flex-col justify-between gap-6 pb-[calc(2rem+env(safe-area-inset-bottom))] pt-1">
        <div className="space-y-[18px]">
          <div className="flex items-center gap-3">
            <Avatar large name={person.name} />
            <div className="min-w-0"><p className="truncate font-semibold">{person.name}</p>{person.detail && <p className="text-sm text-app-muted">{person.detail}</p>}</div>
          </div>
          <div>
            <div className="flex items-center gap-3">
              <label className="flex min-w-0 flex-1 items-center rounded-xl text-[52px] font-bold leading-[58px] tracking-[-0.035em] focus-within:ring-2 focus-within:ring-app-blue/40">
                <span aria-hidden>{currency === 'EUR' ? '€' : '$'}</span>
                <input aria-label={`Amount in ${currency === 'EUR' ? 'euros' : 'dollars'}`} aria-describedby="amount-note" inputMode="decimal" autoComplete="off" placeholder="0" value={amount} onChange={event => change(event.target.value)}
                  className="w-full min-w-0 bg-transparent !text-[52px] tabular-nums placeholder:text-app-control focus:outline-none" />
              </label>
              <div className="relative shrink-0">
                <select aria-label="Currency" value={currency} onChange={event => onCurrency(event.target.value === 'USD' ? 'USD' : 'EUR')}
                  className="h-11 appearance-none rounded-full bg-app-surface pl-4 pr-9 text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-app-blue">
                  <option value="EUR">Euros</option><option value="USD">Dollars</option>
                </select>
                <ChevronDown aria-hidden className="pointer-events-none absolute right-3 top-1/2 h-5 w-5 -translate-y-1/2" />
              </div>
            </div>
            <p id="amount-note" role={tooMuch ? 'alert' : undefined} className={cn('mt-1 min-h-5 text-sm', tooMuch ? 'font-semibold text-app-warning' : 'text-app-muted')}>
              {balance === null ? '' : tooMuch ? `That's more than the ${formatMoney(balance, currency)} you have` : `You have ${formatMoney(balance, currency)}`}
            </p>
          </div>
          <div role="group" aria-label="Quick amounts" className="grid grid-cols-4 gap-2">
            {quickAmounts.map(value => (
              <button key={value} type="button" aria-pressed={cents === value * 100} onClick={() => onAmount(String(value))}
                className={cn('min-h-11 rounded-full text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-app-blue focus-visible:ring-offset-2', cents === value * 100 ? 'bg-app-blue text-white' : 'bg-app-surface hover:bg-app-soft')}>
                {currency === 'EUR' ? '€' : '$'}{value}
              </button>
            ))}
          </div>
          <section aria-labelledby="arrive">
            <h2 id="arrive" className="mb-2.5 text-lg font-semibold tracking-tight">How should it arrive?</h2>
            <ul className="space-y-2.5">
              {waysToArrive.map(({ name, detail, icon: Icon, available }) => (
                <li key={name} aria-current={available ? 'true' : undefined}
                  className={cn('flex min-h-[72px] items-center gap-3.5 rounded-xl px-4 py-3', available ? 'border-2 border-app-blue bg-app-soft' : 'border border-app-line text-app-muted')}>
                  <Icon aria-hidden className={cn('h-6 w-6 shrink-0', available && 'text-app-blue')} />
                  <span><span className="block font-semibold">{name}</span><span className="block text-sm text-app-muted">{detail}</span></span>
                </li>
              ))}
            </ul>
          </section>
        </div>
        <AppButton disabled={cents === 0 || tooMuch} onClick={onContinue}>Continue</AppButton>
      </Column>
    </Screen>
  );
}

const SendMoney = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const { user } = useAuth();
  const { recipients, recipientsError } = useFavoriteRecipients();
  const { currency: preferred } = useUserAccount();
  // Only the id is taken from navigation; the person always comes from this owner's saved list.
  const [personId, setPersonId] = useState<string | null>(() => {
    const id: unknown = (location.state as { selectedContact?: { id?: unknown } } | null)?.selectedContact?.id;
    return typeof id === 'string' ? id : null;
  });
  const [linkEmail] = useState(() => payLinkEmail(location.hash));
  const [addingNew, setAddingNew] = useState(!!linkEmail);
  const [newPerson, setNewPerson] = useState<Recipient | null>(null);
  const [amount, setAmount] = useState('');
  const [chosenCurrency, setCurrency] = useState<SendCurrency | null>(null);
  const [checking, setChecking] = useState(false);
  const currency = chosenCurrency ?? (preferred === 'USD' ? 'USD' : 'EUR');
  const saved = recipientsError ? undefined : recipients?.find(candidate => candidate.id === personId && candidate.user_id === user?.id);

  const person: Recipient | null = newPerson ?? (saved ? { name: saved.recipient_name, detail: saved.country } : null);

  if (addingNew) {
    return <SomeoneNew initialEmail={linkEmail} onBack={() => setAddingNew(false)} onConfirm={found => {
      setNewPerson({ name: found.name ?? found.email, detail: found.country ?? undefined });
      setChecking(false);
      setAddingNew(false);
    }} />;
  }
  if (!person) return <PersonStep onBack={() => navigate('/dashboard')} onNew={() => setAddingNew(true)} onSelect={id => { setChecking(false); setPersonId(id); }} />;

  const cents = toCents(amount);
  if (!checking || cents === 0) {
    return <AmountStep person={person} amount={amount} currency={currency} onAmount={setAmount} onCurrency={setCurrency}
      onBack={() => { setPersonId(null); setNewPerson(null); }} onContinue={() => setChecking(true)} />;
  }

  // Independent of the disabled control: this handler cannot start a transfer.
  const handleSend = () => { toast.error('Sending is not available yet. Nothing was sent.'); };

  return (
    <Screen>
      <TopBar title="Check and send" onBack={() => setChecking(false)} />
      <Column className="flex flex-1 flex-col justify-between gap-8 pb-[calc(2rem+env(safe-area-inset-bottom))] pt-3">
        <div className="space-y-7">
          <div>
            <p className="text-app-muted">You're sending</p>
            <p className="break-words text-[52px] font-bold leading-[58px] tracking-[-0.035em] tabular-nums">{formatMoney(cents / 100, currency)}</p>
          </div>
          <RouteLine state="ready" from={{ name: 'You' }} to={person} />
          <CostList lines={[{ label: 'How', value: 'Alprax balance' }, { label: 'Fee', value: 'Not set yet' }]} />
        </div>
        <div className="space-y-3.5">
          <p role="status" className="rounded-2xl bg-app-warning-soft p-4"><span className="font-semibold text-app-warning">Sending is not available yet.</span> We're still testing transfers, so nothing will be sent. You'll see the fee and the total here once it opens.</p>
          <AppButton disabled onClick={handleSend}>Send {formatMoney(cents / 100, currency)}</AppButton>
        </div>
      </Column>
    </Screen>
  );
};

export default SendMoney;
