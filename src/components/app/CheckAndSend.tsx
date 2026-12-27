import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { reloadOnce } from '@/app-pages';
import { useAuth } from '@/contexts/AuthContext';
import { useSendingBlock } from '@/hooks/useSendingBlock';
import { useStellarAccount } from '@/hooks/useStellarAccount';
import { townOf } from '@/lib/land';
import { formatMoney } from '@/lib/transfer-display';
import type { SendOutcome, TestMoneyOrder, TestMoneyQuote } from '@/services/stellar/send-test-money';
import { t } from '@/lib/language';
import { toPerson } from '@/lib/people-text';
import { lookFor } from './scenery/looks';
import { SendingBlock } from './SendingBlock';
import { SlideToSend } from './SlideToSend';
import { Actions, AppButton, CostList, Note, Screen, TextLink } from './ui';

// Loaded here, because it brings the whole Stellar SDK. The fee needs it first, so a reload never interrupts a payment.
const money = () => import('@/services/stellar/send-test-money').catch(reloadOnce);

interface Props {
  person: { name: string; detail?: string; handle?: string; address?: string | null };
  cents: number; currency: 'EUR' | 'USD'; onBack: () => void;
}

/** Step 3 on the dev site: today's fee, then one slide sends test money. */
export function CheckAndSend(props: Props) {
  const { user } = useAuth();
  const { publicKey } = useStellarAccount();
  // A different account starts over, so nothing shown for one can be sent by another.
  return <Check key={`${user?.id}:${publicKey}`} {...props} ownerId={user?.id} source={publicKey} />;
}

function Check({ person, cents, currency, onBack, ownerId, source }: Props & { ownerId?: string; source?: string }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [state, setState] = useState<'idle' | 'sending' | 'asking' | Exclude<SendOutcome['kind'], 'arrived'>>('idle');
  const [slid, setSlid] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const work = useRef<AbortController | null>(null);
  const sent = useRef<{ order: TestMoneyOrder; quote: TestMoneyQuote } | null>(null);
  useEffect(() => () => { work.current?.abort(); work.current = null; }, []);

  const block = useSendingBlock();
  const busy = state === 'sending' || state === 'asking';
  const unsure = state === 'checking' || state === 'asking';
  const order = ownerId && source && person.address ? { ownerId, source, destination: person.address, cents, currency } : null;
  const { data: quote, isError, isFetching, refetch } = useQuery({
    queryKey: ['test-money-quote', order],
    enabled: !!order && !busy && !unsure,
    queryFn: async () => (await money()).quoteTestMoney(order!),
    refetchInterval: 60_000, staleTime: 0, gcTime: 0, retry: 1,
  });

  const run = async (kind: 'sending' | 'asking') => {
    if (work.current || !sent.current) return;
    const { order, quote } = sent.current;
    const controller = work.current = new AbortController();
    const assertCurrent = () => { if (work.current !== controller) throw new Error('Payment screen closed'); };
    setState(kind);
    const { sendTestMoney, checkTestMoney, rememberRecipient } = await money();
    const outcome = await (kind === 'sending' ? sendTestMoney : checkTestMoney)(order, quote, assertCurrent, controller.signal);
    if (outcome.kind === 'arrived') await rememberRecipient(order, quote, outcome.hash, { name: person.name, country: person.detail });
    if (work.current !== controller) return;
    work.current = null;
    if (outcome.kind !== 'arrived') {
      setSlid(0);
      setAttempt(count => count + 1);
      return setState(outcome.kind);
    }
    for (const queryKey of [['transaction-history'], ['stellar', 'account'], ['user-account']]) void queryClient.invalidateQueries({ queryKey });
    navigate(`/history/${outcome.hash}`, { replace: true, state: { sentTo: { name: person.name, country: person.detail, address: person.address, currency } } });
  };
  const send = () => {
    if (block || !order || quote?.kind !== 'ready' || busy || unsure) return;
    sent.current = { order, quote };
    void run('sending');
  };

  const sum = formatMoney(cents / 100, currency);
  const first = person.name.includes('@') ? null : person.name.trim().split(/\s+/)[0];
  const ready = quote?.kind === 'ready' ? quote : null;
  const fee = !ready ? '–' : ready.fee < 0.01 ? t('Less than {amount}', { amount: formatMoney(0.01, currency) }) : formatMoney(ready.fee, currency);
  return (
    <Screen sheet view="amount" top={<p>{t('Step 3 of 3')}</p>} onBack={busy ? undefined : onBack}
      scene={{ flight: { from: 0, to: slid * 0.72 }, other: { look: lookFor(person.name), town: townOf(person.detail) } }}
      hero={<><h1>{sum}</h1><p className="ax-sub">{toPerson(person.name, person.detail)}</p></>}>
      <h2>{t('Check and send')}</h2>
      <CostList lines={[
        ...(person.handle ? [{ label: person.handle.startsWith('@') ? t('Their username') : t('Their email'), value: person.handle }] : []),
        { label: first ? t('{name} gets', { name: first }) : t('They get'), value: t('About {amount}', { amount: sum }) },
        { label: t('Fee'), value: fee }, { label: t('Money'), value: t('Test money') },
      ]} />
      <div className="mb-4 mt-2">
        {unsure ? <Note role="status" title={t("We're still checking")}>{t("Please don't send it again. We don't know yet whether your money arrived.")}</Note>
          : state === 'sending' ? <Note role="status" title={t('Sending…')}>{t('This can take up to half a minute. Please keep this page open.')}</Note>
          : state === 'wait' ? <Note role="status" title={t('Not sent yet')}>{t('An earlier payment is still being checked, so this one was not sent. Try again in about 6 minutes.')}</Note>
          : state === 'not-sent' ? <Note role="status" title={t("It wasn't sent")}>{t('Your money is still in your account. You can try again.')}</Note>
          : state === 'stopped' ? <Note role="status" title={t("We couldn't send it")}>{t('Look at your history before you try again.')}</Note>
          : block ? <SendingBlock reason={block} />
          : !person.address ? <Note role="status" title={t("We can't send to them yet")}>{t('Go back and look them up by email or @username.')}</Note>
          : quote?.kind === 'cannot-receive' ? <Note role="status" title={t("They can't get money yet")}>{t('Ask them to open Alprax and finish setting up.')}</Note>
          : quote?.kind === 'too-little' ? <Note role="status" title={t("That's more than you can send")}>{t('Go back and choose a smaller amount.')}</Note>
          : isError && !isFetching ? <Note role="alert" title={t("We can't show the fee right now")}>{t('Nothing was sent.')}{' '}<TextLink onClick={() => void refetch()}>{t('Try again')}</TextLink></Note>
          : !ready ? <Note role="status" title={t("Getting today's fee…")} />
          : <Note title={t('This is test money')}>{t('It has no real value. Check the name and the amount, then send.')}</Note>}
      </div>
      {unsure ? (
        <Actions>
          <AppButton disabled={busy} onClick={() => void run('asking')}>{busy ? t('Checking…') : t('Check again')}</AppButton>
          <AppButton tone="secondary" disabled={busy} onClick={() => navigate('/history')}>{t('Go to history')}</AppButton>
        </Actions>
      ) : <SlideToSend key={attempt} disabled={!ready || busy || !!block} label={t('Send {amount}', { amount: sum })} hint={busy ? t('Sending…') : ready && !block ? undefined : t('Not ready yet')} onProgress={setSlid} onSend={send} />}
    </Screen>
  );
}
