import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { reloadOnce } from '@/app-pages';
import { useAuth } from '@/contexts/AuthContext';
import { useSendingBlock } from '@/hooks/useSendingBlock';
import { useStellarAccount } from '@/hooks/useStellarAccount';
import { townOf } from '@/lib/land';
import { confirmOnDevice } from '@/lib/native/app-lock';
import { formatMoney } from '@/lib/transfer-display';
import type { EarlierPayment, EuroOrder, SendOutcome } from '@/lib/send-euros';
import { t } from '@/lib/language';
import { countryText, toPerson } from '@/lib/people-text';
import { euroIssuer } from '@/services/stellar/euro-config';
import { lookFor } from './scenery/looks';
import { SendingBlock } from './SendingBlock';
import { SlideToSend } from './SlideToSend';
import { Actions, AppButton, CostList, Note, Screen, TextLink } from './ui';

// Loaded here, because it brings the whole Stellar SDK. The check before sending needs it first, so a reload never interrupts a payment.
const money = () => import('@/lib/send-euros').catch(reloadOnce);

const EARLIER = {
  'same-person': 'You already sent them {amount}. Only send now if you want to send more.',
  'someone-else': 'You sent {amount} to someone else. This is a new payment.',
  bill: 'You paid a bill of {amount}. It is in your bills.',
} as const;

type Person = { name: string; detail?: string; handle?: string; address?: string | null };
/** What to pay instead of sending to a person. The money goes to Alprax, which passes it on. */
type BillToPay = { id: string; name: string; country: string; lines: { label: string; value: ReactNode }[] };
interface Props { person: Person; bill?: BillToPay; cents: number; onBack: () => void }

/** The last step on the dev site: a check, then one slide sends test euros to a person or pays a bill. */
export function CheckAndSend({ person, bill, ...props }: Omit<Props, 'person' | 'bill'> & ({ person: Person; bill?: undefined } | { person?: undefined; bill: BillToPay })) {
  const { user } = useAuth();
  const { publicKey } = useStellarAccount();
  // A different account starts over, so nothing shown for one can be sent by another.
  return <Check key={`${user?.id}:${publicKey}`} {...props} bill={bill} person={bill ? { name: bill.name, detail: bill.country, address: euroIssuer } : person} ownerId={user?.id} source={publicKey} />;
}

function Check({ person, bill, cents, onBack, ownerId, source }: Props & { ownerId?: string; source?: string }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [state, setState] = useState<'idle' | 'sending' | 'asking' | Exclude<SendOutcome['kind'], 'arrived'>>('idle');
  const [slid, setSlid] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const work = useRef<AbortController | null>(null);
  const [refusal, setRefusal] = useState('');
  const sent = useRef<EuroOrder | null>(null);
  // Only the first check can find it, and the check repeats every minute.
  const [arrived, setArrived] = useState<EarlierPayment>();
  useEffect(() => () => { work.current?.abort(); work.current = null; }, []);

  const block = useSendingBlock();
  const busy = state === 'sending' || state === 'asking';
  const unsure = state === 'checking' || state === 'asking';
  const order = ownerId && source && person.address ? { ownerId, source, destination: person.address, cents, ...(bill && { bill: bill.id }) } : null;
  const { data: quote, isError, isFetching, refetch } = useQuery({
    queryKey: ['euro-quote', order],
    enabled: !!order && !busy && !unsure,
    queryFn: async ({ signal }) => {
      const quote = await (await money()).quoteEuros(order!, signal);
      if (quote.kind === 'ready' && quote.arrived) setArrived(quote.arrived);
      return quote;
    },
    refetchInterval: 60_000, staleTime: 0, gcTime: 0, retry: 1,
  });

  const run = async (kind: 'sending' | 'asking') => {
    if (work.current || !sent.current) return;
    const order = sent.current;
    const controller = work.current = new AbortController();
    const assertCurrent = () => { if (work.current !== controller) throw new Error('Payment screen closed'); };
    setState(kind);
    const { sendEuros, checkEuros, rememberRecipient } = await money();
    // In the phone apps only: their fingerprint, face or phone code, right before the payment is signed.
    if (kind === 'sending' && !await confirmOnDevice(t(bill ? 'Pay {amount}' : 'Send {amount}', { amount: formatMoney(order.cents / 100, 'EUR') }))) {
      if (work.current !== controller) return;
      work.current = null;
      setSlid(0);
      setAttempt(count => count + 1);
      return setState('idle');
    }
    const outcome = await (kind === 'sending' ? sendEuros(order, assertCurrent, controller.signal) : checkEuros(order, controller.signal));
    if (outcome.kind === 'arrived' && !bill) await rememberRecipient(order, outcome.hash, { name: person.name, country: person.detail });
    if (work.current !== controller) return;
    work.current = null;
    if (outcome.kind !== 'arrived') {
      setSlid(0);
      setAttempt(count => count + 1);
      if (outcome.kind === 'refused') setRefusal(outcome.reason);
      return setState(outcome.kind);
    }
    for (const queryKey of [['transaction-history'], ['stellar', 'account'], ['user-account'], ['bills']]) void queryClient.invalidateQueries({ queryKey });
    if (bill) return navigate(`/bills/${bill.id}`, { replace: true });
    navigate(`/history/${outcome.hash}`, { replace: true, state: { sentTo: { name: person.name, country: person.detail, address: person.address, currency: 'EUR' } } });
  };
  const send = () => {
    if (block || !order || quote?.kind !== 'ready' || busy || unsure) return;
    sent.current = order;
    void run('sending');
  };

  const sum = formatMoney(cents / 100, 'EUR');
  const first = person.name.includes('@') ? null : person.name.trim().split(/\s+/)[0];
  const ready = quote?.kind === 'ready';
  return (
    <Screen sheet view="amount" top={<p>{bill ? t('Step 2 of 2') : t('Step 3 of 3')}</p>} onBack={busy ? undefined : onBack}
      scene={{ flight: { from: 0, to: slid * 0.72 }, other: { look: lookFor(person.name), town: townOf(person.detail) } }}
      hero={<><h1>{sum}</h1><p className="ax-sub">{bill ? t('{bill} in {country}', { bill: bill.name, country: countryText(bill.country) ?? '' }) : toPerson(person.name, person.detail)}</p></>}>
      <h2>{bill ? t('Check and pay') : t('Check and send')}</h2>
      <CostList lines={bill ? [...bill.lines, { label: t('Fee'), value: formatMoney(0, 'EUR') }] : [
        ...(person.handle ? [{ label: person.handle.startsWith('@') ? t('Their username') : t('Their email'), value: person.handle }] : []),
        { label: first ? t('{name} gets', { name: first }) : t('They get'), value: sum },
        { label: t('Fee'), value: formatMoney(0, 'EUR') }, { label: t('Money'), value: t('Test money') },
      ]} />
      <div className="mb-4 mt-2">
        {unsure ? <Note role="status" title={t("We're still checking")}>{t("Please don't send it again. We don't know yet whether your money arrived.")}</Note>
          : state === 'sending' ? <Note role="status" title={t('Sending…')}>{t('This can take up to half a minute. Please keep this page open.')}</Note>
          : state === 'refused' ? <SendingBlock reason={refusal} />
          : state === 'not-sent' ? <Note role="status" title={t("It wasn't sent")}>{t('Your money is still in your account. You can try again.')}</Note>
          : state === 'stopped' ? <Note role="status" title={t("We couldn't send it")}>{t('Look at your history before you try again.')}</Note>
          : block ? <SendingBlock reason={block} />
          : !person.address ? <Note role="status" title={t("We can't send to them yet")}>{t('Go back and look them up by email or @username.')}</Note>
          : quote?.kind === 'refused' ? <SendingBlock reason={quote.reason} cents={quote.cents} />
          : quote?.kind === 'cannot-receive' ? <Note role="status" title={t("They can't get money yet")}>{t('Ask them to open Alprax and finish setting up.')}</Note>
          : quote?.kind === 'too-little' ? <Note role="status" title={t("That's more than you can send")}>{t('Go back and choose a smaller amount.')}</Note>
          : isError && !isFetching ? <Note role="alert" title={t("We can't check this right now")}>{t('Nothing was sent.')}{' '}<TextLink onClick={() => void refetch()}>{t('Try again')}</TextLink></Note>
          : !ready ? <Note role="status" title={t('One moment…')} />
          : arrived ? <Note role="status" title={t('Your earlier payment arrived')}>{t(EARLIER[arrived.to], { amount: formatMoney(arrived.cents / 100, 'EUR') })}</Note>
          : <Note title={t('This is test money')}>{bill ? t('No real bill is paid.') : t('It has no real value. Check the name and the amount, then send.')}</Note>}
      </div>
      {unsure ? (
        <Actions>
          <AppButton disabled={busy} onClick={() => void run('asking')}>{busy ? t('Checking…') : t('Check again')}</AppButton>
          <AppButton tone="secondary" disabled={busy} onClick={() => navigate(bill ? '/bills' : '/history')}>{bill ? t('Go to your bills') : t('Go to history')}</AppButton>
        </Actions>
      ) : <SlideToSend key={attempt} disabled={!ready || busy || !!block} label={t(bill ? 'Pay {amount}' : 'Send {amount}', { amount: sum })} again={bill && t('Press again to pay')}
        hint={busy ? t('Sending…') : !ready || block ? t('Not ready yet') : bill ? t('Slide to pay') : undefined} onProgress={setSlid} onSend={send} />}
    </Screen>
  );
}
