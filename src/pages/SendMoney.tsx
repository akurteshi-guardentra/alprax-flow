import { useState, type CSSProperties } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { ChevronDown, ChevronRight, Delete, Search, UserPlus } from 'lucide-react';
import { toast } from 'sonner';
import { AppButton, Avatar, CostList, Line, Note, RoundIcon, Screen, TextLink } from '@/components/app/ui';
import { CheckAndSend } from '@/components/app/CheckAndSend';
import { SendingNotice } from '@/components/app/SendingBlock';
import { SlideToSend } from '@/components/app/SlideToSend';
import { SomeoneNew } from '@/components/app/SomeoneNew';
import { lookFor } from '@/components/app/scenery/looks';
import { useAuth } from '@/contexts/AuthContext';
import { useFavoriteRecipients } from '@/hooks/useFavoriteRecipients';
import { useUserAccount } from '@/hooks/useUserAccount';
import { townOf } from '@/lib/land';
import { payLinkHandle } from '@/lib/pay-link';
import { isAccountAddress } from '@/lib/stellar/address';
import { decimalMark, formatMoney } from '@/lib/transfer-display';
import { testPaymentsEnabled } from '@/services/stellar/test-payment-config';
import { countryText, toPerson } from '@/lib/people-text';
import { t } from '@/lib/language';

type SendCurrency = 'EUR' | 'USD';
type Recipient = { name: string; detail?: string; handle?: string; address?: string | null };
const quickAmounts = [20, 50, 100, 200];
const firstName = (person: Recipient) => person.name.includes('@') ? person.name : person.name.trim().split(/\s+/)[0];
const typedAmount = /^\d{1,7}(\.\d{0,2})?$/;

/** Whole cents from what was typed, or 0 while it isn't a usable amount. */
function toCents(text: string): number {
  if (!typedAmount.test(text)) return 0;
  const [whole, fraction = ''] = text.split('.');
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
}

function PersonStep({ onBack, onSelect, onNew }: { onBack: () => void; onSelect: (id: string) => void; onNew: () => void }) {
  const { user } = useAuth();
  const { recipients, isLoading, recipientsError, refetchRecipients } = useFavoriteRecipients();
  const [search, setSearch] = useState('');
  const people = recipientsError ? [] : (recipients ?? []).filter(person => person.user_id === user?.id);
  const visible = people.filter(person => person.recipient_name.toLowerCase().includes(search.trim().toLowerCase()));
  const standing = people.slice(0, 3).map(person => ({ key: person.id, look: lookFor(person.recipient_name), name: firstName({ name: person.recipient_name }), onSelect: () => onSelect(person.id) }));
  return (
    <Screen nav view="pick" title={t('Who is it for?')} top={<p>{t('Step 1 of 3')}</p>} onBack={onBack} scene={{ people: standing }}
      hero={people.length > 0 && (
        <label className="ax-search">
          <Search aria-hidden className="h-[22px] w-[22px] shrink-0" />
          <input type="search" aria-label={t('Search your saved people')} placeholder={t('Search your people')} value={search} onChange={event => setSearch(event.target.value)} />
        </label>
      )}>
      {testPaymentsEnabled && <SendingNotice />}
      <h2 className="mb-2">{t('Your people')}</h2>
      {isLoading ? <p role="status" className="py-3 text-app-muted">{t('Loading your people…')}</p>
        : recipientsError ? <div role="alert" className="py-3"><p>{t("We can't show your saved people right now.")}</p><TextLink onClick={() => void refetchRecipients()}>{t('Try again')}</TextLink></div>
        : people.length === 0 ? <p className="pb-3 pt-1 text-app-muted">{t('You have no saved people yet.')}</p>
        : visible.length === 0 ? <p role="status" className="py-3 text-app-muted">{t('Nobody saved matches “{search}”.', { search: search.trim() })}</p>
        : <ul>{visible.map(person => (
          <li key={person.id}>
            <button type="button" onClick={() => onSelect(person.id)} className="ax-row">
              <Line lead={<Avatar name={person.recipient_name} />} title={person.recipient_name} detail={countryText(person.country)} end={<ChevronRight aria-hidden className="h-5 w-5 text-app-muted" />} />
            </button>
          </li>
        ))}</ul>}
      <button type="button" onClick={onNew} className="ax-row">
        <Line lead={<RoundIcon icon={UserPlus} />} title={t('Send to someone new')} detail={t('By their email or @username')} end={<ChevronRight aria-hidden className="h-5 w-5 text-app-muted" />} />
      </button>
    </Screen>
  );
}

function AmountStep({ person, amount, currency, onAmount, onCurrency, onBack, onContinue }: {
  person: Recipient; amount: string; currency: SendCurrency;
  onAmount: (value: string) => void; onCurrency: (value: SendCurrency) => void; onBack: () => void; onContinue: () => void;
}) {
  const { account } = useUserAccount();
  // The screen has its own keypad on phones, so theirs stays closed.
  const [ownKeypad] = useState(() => window.matchMedia?.('(max-width: 719px)')?.matches ?? false);
  const cents = toCents(amount), mark = decimalMark();
  const balance = account?.currency === currency ? account.balance : null;
  const tooMuch = balance !== null && cents > Math.round(balance * 100);
  const change = (value: string) => {
    const next = value.replace(',', '.').replace(/^0+(?=\d)/, '');
    if (next === '' || typedAmount.test(next)) onAmount(next);
  };
  const press = (key: string) => change(key === '.' ? (amount.includes('.') ? amount : `${amount || '0'}.`) : amount + key);
  const shown = amount.replace('.', mark);
  // A comma or a point is much narrower than a digit.
  const width = Math.max(1, shown.length - (amount.includes('.') ? 0.55 : 0)) + 0.12;
  const symbol = currency === 'EUR' ? '€' : '$';
  return (
    <Screen sheet view="amount" top={<p>{t('Step 2 of 3')}</p>} onBack={onBack} scene={{ flight: { from: 0, to: 0 }, other: { look: lookFor(person.name), town: townOf(person.detail) } }}
      hero={<>
        <h1 className="!text-[18px] !font-semibold !leading-snug !tracking-normal">{toPerson(firstName(person), person.detail)}</h1>
        <label className="ax-amount mt-1" style={{ '--n': shown.length + 1.4 } as CSSProperties}>
          <span aria-hidden>{symbol}</span>
          <input aria-label={currency === 'EUR' ? t('Amount in euros') : t('Amount in dollars')} aria-describedby="amount-note" inputMode={ownKeypad ? 'none' : 'decimal'} autoComplete="off" placeholder="0"
            value={shown} onChange={event => change(event.target.value)} style={{ width: `${width}ch` }} />
        </label>
        <p id="amount-note" role={tooMuch ? 'alert' : undefined} className="mt-1 min-h-6 font-semibold">
          {balance === null ? '' : tooMuch ? t("That's more than the {amount} you have", { amount: formatMoney(balance, currency) }) : t('You have {amount}', { amount: formatMoney(balance, currency) })}
        </p>
      </>}>
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="ax-desk">{t('How much?')}</h2>
        <div role="group" aria-label={t('Quick amounts')} className="ax-pills ax-phone !flex-nowrap">
          {quickAmounts.slice(0, 3).map(value => <button key={value} type="button" className="!min-h-11 !px-3.5" aria-pressed={cents === value * 100} onClick={() => onAmount(String(value))}>{symbol}{value}</button>)}
        </div>
        <div className="relative shrink-0">
          <select aria-label={t('Currency')} value={currency} onChange={event => onCurrency(event.target.value === 'USD' ? 'USD' : 'EUR')}
            className="h-11 appearance-none rounded-full bg-app-soft pl-4 pr-9 text-sm font-semibold">
            <option value="EUR">{t('Euros')}</option><option value="USD">{t('Dollars')}</option>
          </select>
          <ChevronDown aria-hidden className="pointer-events-none absolute right-3 top-1/2 h-5 w-5 -translate-y-1/2" />
        </div>
      </div>
      <div role="group" aria-label={t('Quick amounts')} className="ax-pills ax-desk">
        {quickAmounts.map(value => <button key={value} type="button" aria-pressed={cents === value * 100} onClick={() => onAmount(String(value))}>{symbol}{value}</button>)}
      </div>
      <div className="ax-desk py-3"><CostList lines={[{ label: t('To {name}', { name: firstName(person) }), value: cents ? formatMoney(cents / 100, currency) : '–' }, { label: t('Fee'), value: t('Shown before you send') }]} /></div>
      <div role="group" aria-label={t('Keypad')} className="ax-pad">
        {['1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '0'].map(key => <button key={key} type="button" onClick={() => press(key)}>{key === '.' ? mark : key}</button>)}
        <button type="button" aria-label={t('Delete')} onClick={() => onAmount(amount.slice(0, -1))}><Delete aria-hidden className="h-6 w-6" /></button>
      </div>
      <AppButton disabled={cents === 0 || tooMuch} onClick={onContinue}>{t('Continue')}</AppButton>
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
  const [linkHandle] = useState(() => payLinkHandle(location.hash));
  const [addingNew, setAddingNew] = useState(!!linkHandle);
  const [newPerson, setNewPerson] = useState<Recipient | null>(null);
  const [amount, setAmount] = useState('');
  const [chosenCurrency, setCurrency] = useState<SendCurrency | null>(null);
  const [checking, setChecking] = useState(false);
  const [slid, setSlid] = useState(0);
  const currency = chosenCurrency ?? (preferred === 'USD' ? 'USD' : 'EUR');
  const saved = recipientsError ? undefined : recipients?.find(candidate => candidate.id === personId && candidate.user_id === user?.id);

  const person: Recipient | null = newPerson ?? (saved ? { name: saved.recipient_name, detail: saved.country, address: isAccountAddress(saved.stellar_address) ? saved.stellar_address : null } : null);

  if (addingNew) {
    return <SomeoneNew initialHandle={linkHandle} onBack={() => setAddingNew(false)} onConfirm={found => {
      setNewPerson({ name: found.name ?? found.handle, detail: found.country ?? undefined, handle: found.handle, address: found.address });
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

  if (testPaymentsEnabled) return <CheckAndSend person={person} cents={cents} currency={currency} onBack={() => setChecking(false)} />;

  // Independent of the disabled control: this handler cannot start a transfer.
  const handleSend = () => { toast.error(t('Sending is not available yet. Nothing was sent.')); };

  const sum = formatMoney(cents / 100, currency);
  return (
    <Screen sheet view="amount" top={<p>{t('Step 3 of 3')}</p>} onBack={() => setChecking(false)}
      scene={{ flight: { from: 0, to: slid * 0.72 }, other: { look: lookFor(person.name), town: townOf(person.detail) } }}
      hero={<><h1>{sum}</h1><p className="ax-sub">{toPerson(person.name, person.detail)}</p></>}>
      <h2>{t('Check and send')}</h2>
      <CostList lines={[
        ...(person.handle ? [{ label: person.handle.startsWith('@') ? t('Their username') : t('Their email'), value: person.handle }] : []),
        { label: person.name.includes('@') ? t('They get it') : t('{name} gets it', { name: firstName(person) }), value: t('In their Alprax balance') }, { label: t('Fee'), value: t('Not set yet') },
      ]} />
      <Note role="status" title={t('Sending is not available yet.')} className="mb-4 mt-2">{t("We're still testing, so nothing will be sent. You'll see the fee and the total here once it opens.")}</Note>
      <SlideToSend disabled label={t('Send {amount}', { amount: sum })} hint={t('Not open yet')} onProgress={setSlid} onSend={handleSend} />
    </Screen>
  );
};

export default SendMoney;
