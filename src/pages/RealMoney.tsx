import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowDownLeft, ArrowUpRight, KeyRound, Repeat } from 'lucide-react';
import { reloadOnce } from '@/app-pages';
import { SlideToSend } from '@/components/app/SlideToSend';
import { Actions, AppButton, BigMoney, CostList, Line, Note, RoundIcon, Screen, TextField, TextLink } from '@/components/app/ui';
import { useAuth } from '@/contexts/AuthContext';
import { cleanAmount, toCents, typedAmount } from '@/lib/amount';
import { dateText, t, type Text } from '@/lib/language';
import { confirmOnDevice } from '@/lib/native/app-lock';
import { formatMoney } from '@/lib/transfer-display';
import type { RealOutcome, RealPayment, RealState } from '@/services/real-money/client';

// Loaded here, because it brings the whole Stellar SDK.
const load = async () => (await import('@/services/real-money/client').catch(reloadOnce)).browserRealMoney();
type Step = Exclude<RealPayment['kind'], 'open'>;

const TITLES: Record<Step, Text> = { buy: 'Buy euros', pay: 'Send to your other account', back: 'Change euros back', finish: 'Send what is left to your exchange' };
const PRICE: Partial<Record<Step, Text>> = { buy: 'It costs at most', back: 'It brings at least', finish: 'It sends' };
const money = (cents: number) => formatMoney(cents / 100, 'EUR');
const xlmText = (xlm: string) => `${Number(xlm).toFixed(2)} XLM`;
const short = (address: string) => `${address.slice(0, 4)}…${address.slice(-4)}`;

function reasonText(reason: string): string {
  if (reason === 'retry') return t('The price moved. Nothing was sent. Look at it again.');
  if (reason === 'no-fair-price') return t('There is no fair price for euros right now. Nothing was sent. Try again later.');
  if (/-limit$/.test(reason)) return t('This is more than the test allows. Nothing was sent.');
  if (reason === 'too-little' || reason === 'needs-xlm' || reason === 'nothing-left') return t("There isn't enough money for this. Nothing was sent.");
  if (reason === 'waiting') return t('An earlier step is still open. Try again in about 4 minutes.');
  if (reason === 'closed') return t('Nothing can be sent. The money stays where it is.');
  return t("This isn't possible right now. Nothing was sent.");
}
const reasonOf = (error: unknown) => String((error as { reason?: unknown } | null)?.reason ?? '');

/** The owner's own test with real euros. Reachable only while the switch is on: docs/REAL-MONEY-TEST.md. */
const RealMoney = () => {
  const { user } = useAuth();
  return user ? <Test key={user.id} owner={user.id} /> : null;
};

function Test({ owner }: { owner: string }) {
  const navigate = useNavigate();
  const [step, setStep] = useState<Step | null>(null);
  const [cents, setCents] = useState(0);
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<RealOutcome | null>(null);
  const [copied, setCopied] = useState(false);
  const shown = useRef(true);
  useEffect(() => { shown.current = true; return () => { shown.current = false; }; }, []);

  const { data: state, error, refetch, isFetching } = useQuery({ queryKey: ['real-money', owner], retry: 1, gcTime: 0, staleTime: 0, refetchOnWindowFocus: false,
    queryFn: async () => {
      const app = await load();
      // One whose answer got lost comes first, whatever the page was closed for.
      const earlier = await app.resume(owner).catch(() => null);
      if (earlier && shown.current) setOutcome(earlier);
      return app.state(owner);
    } });
  const checking = step !== null && (step === 'finish' || cents > 0) && !outcome;
  const quote = useQuery({ queryKey: ['real-money-quote', owner, step, cents], enabled: checking && !busy, retry: false, gcTime: 0, staleTime: 0, refetchInterval: 60_000,
    queryFn: async () => (await load()).quote(owner, step!, cents) });

  const leave = () => { setStep(null); setCents(0); setTyped(''); setOutcome(null); void refetch(); };
  const run = async (work: (app: Awaited<ReturnType<typeof load>>) => Promise<RealOutcome | null>) => {
    if (busy) return;
    setBusy(true);
    let result: RealOutcome | null;
    try { result = await work(await load()); } catch { result = { kind: 'checking' }; }
    if (!shown.current) return;
    setBusy(false);
    setOutcome(result);
    void refetch();
  };
  const open = () => run(app => app.send(owner, 'open', 0, { xlm: '0.0000000', other: null }));
  const send = async (state: RealState) => {
    const xlm = quote.data?.xlm;
    if (!step || !xlm || busy) return;
    if (!await confirmOnDevice(t(TITLES[step]))) return;
    void run(app => app.send(owner, step, cents, { xlm, other: state.other }));
  };

  if (!state) return (
    <Screen title={t('Real-money test')} onBack={() => navigate('/profile')}>
      {!error ? <p role="status">{t('One moment…')}</p>
        : reasonOf(error) === 'not-yours' ? <Note role="alert" title={t("This account can't use it")}>{t('The real-money test works only for two accounts of the owner.')}</Note>
        : <><Note role="alert" title={t("We can't show this right now")} /><Actions><AppButton disabled={isFetching} onClick={() => void refetch()}>{t('Try again')}</AppButton></Actions></>}
    </Screen>
  );

  const mine = state.euros === null ? 0 : Number(BigInt(state.euros) / 100_000n);
  const most = step === 'buy' ? state.buyLeftCents : step === 'pay' ? Math.min(mine, state.paymentCents, state.dayLeftCents) : mine;
  const top = <p>{t('Account {number} of 2', { number: state.slot })}</p>;

  if (outcome) return (
    <Screen title={t('Real-money test')} top={top}>
      {outcome.kind === 'done' ? <Note role="status" title={t('This is done')}>{t("It is in Stellar's public ledger.")}{' '}
        <a className="font-semibold text-app-link underline" href={`https://stellar.expert/explorer/public/tx/${outcome.hash}`} target="_blank" rel="noreferrer">{t('See it in the public ledger')}</a></Note>
        : outcome.kind === 'checking' ? <Note role="status" title={t("We're still checking")}>{t("It may still go through. Don't start another one.")}</Note>
        : <Note role="alert" title={t("It wasn't sent")}>{outcome.kind === 'refused' ? reasonText(outcome.reason) : t('Nothing was sent. Try again.')}</Note>}
      <Actions>{outcome.kind === 'checking' ? <AppButton disabled={busy} onClick={() => void run(app => app.resume(owner))}>{busy ? t('Checking…') : t('Check again')}</AppButton>
        : <AppButton onClick={leave}>{t('Done')}</AppButton>}</Actions>
    </Screen>
  );

  if (step && !checking) {
    const wanted = toCents(typed);
    const next = (event: FormEvent) => { event.preventDefault(); if (wanted > 0 && wanted <= most) setCents(wanted); };
    return (
      <Screen title={t(TITLES[step])} top={top} onBack={leave}>
        <form onSubmit={next}>
          <h2 className="ax-roomy">{t('How much?')}</h2>
          <TextField label={t('Euros')} hint={t('You can choose up to {amount} now.', { amount: money(most) })} value={typed} inputMode="decimal" autoComplete="off" required
            onChange={event => { const text = cleanAmount(event.target.value); if (!text || typedAmount.test(text)) setTyped(text); }} />
          <Actions><AppButton type="submit" disabled={wanted <= 0 || wanted > most}>{t('Continue')}</AppButton></Actions>
        </form>
      </Screen>
    );
  }

  if (step) {
    const price = PRICE[step], to = step === 'pay' ? state.other : step === 'finish' ? state.returnTo?.address : null;
    return (
      <Screen title={cents ? money(cents) : t('Real-money test')} sub={t(TITLES[step])} top={top} onBack={busy ? undefined : () => (step === 'finish' ? leave() : setCents(0))}>
        <h2>{t('Check with real money')}</h2>
        <CostList lines={[
          ...(cents ? [{ label: t('Euros'), value: money(cents) }] : []),
          ...(price ? [{ label: t(price), value: quote.data ? xlmText(quote.data.xlm) : t('One moment…') }] : [{ label: t('Fee'), value: money(0) }]),
          ...(to ? [{ label: t('To'), value: short(to) }] : []),
          ...(step === 'finish' && state.returnTo?.memo ? [{ label: 'Memo', value: state.returnTo.memo }] : []),
        ]} />
        <div className="mb-4 mt-2">
          {busy ? <Note role="status" title={t('Sending…')}>{t('This can take up to half a minute. Please keep this page open.')}</Note>
            : quote.error ? <Note role="alert" title={t("It wasn't sent")}>{reasonOf(quote.error) ? reasonText(reasonOf(quote.error)) : t("We can't show this right now")}{' '}<TextLink onClick={() => void quote.refetch()}>{t('Try again')}</TextLink></Note>
            : <Note title={t('This is real money')}>{t("This can't be undone.")}</Note>}
        </div>
        <SlideToSend label={t(TITLES[step])} disabled={busy || !quote.data || !!quote.error} onSend={() => void send(state)} />
      </Screen>
    );
  }

  const needsXlm = Number(state.treasuryXlm) < (state.ready ? 1 : 3);
  return (
    <Screen title={t('Real-money test')} top={top} onBack={() => navigate('/profile')} hero={state.ready && <><BigMoney amount={mine / 100} currency="EUR" /><p className="ax-sub">{t('Real euros in this account')}</p></>}>
      {!state.open ? <Note role="status" title={t('The real-money test is switched off')}>{t('Nothing can be sent. The money stays where it is.')}</Note> : <>
        {needsXlm && <Note title={t("Alprax's account needs XLM first")}>
          {t('Send XLM from your exchange to this address. It needs no memo.')}
          <code className="my-2 block break-all text-sm">{state.treasury}</code>
          <TextLink onClick={() => void navigator.clipboard.writeText(state.treasury).then(() => setCopied(true), () => {})}>{copied ? t('Copied') : t('Copy the address')}</TextLink>
        </Note>}
        {!needsXlm && <p className="text-sm text-app-muted">{t("Alprax's account has {amount} XLM to spend", { amount: Number(state.treasuryXlm).toFixed(2) })}</p>}
        {!state.ready && !needsXlm && <p className="mt-2">{t("This makes a new wallet for real euros. It needs your key and Alprax's key for every payment.")}</p>}
        {state.ready && !state.other && <Note className="mt-3" title={t('Set up your other account first')}>{t('Sign in with it and open this page.')}</Note>}
        <Actions>
          {!state.ready ? <AppButton disabled={busy || needsXlm} onClick={() => void open()}>{busy ? t('One moment…') : t('Set up this account')}</AppButton> : <>
            {mine > 0 && state.other && <AppButton onClick={() => setStep('pay')}>{t(TITLES.pay)}</AppButton>}
            {state.buyLeftCents > 0 && !needsXlm && <AppButton tone={mine > 0 ? 'secondary' : 'primary'} onClick={() => setStep('buy')}>{t(TITLES.buy)}</AppButton>}
            {mine > 0 && <AppButton tone="secondary" onClick={() => setStep('back')}>{t(TITLES.back)}</AppButton>}
            {mine === 0 && state.returnTo && !needsXlm && <AppButton tone="secondary" onClick={() => setStep('finish')}>{t(TITLES.finish)}</AppButton>}
          </>}
        </Actions>
      </>}
      {state.payments.length > 0 && <><h2 className="mt-6">{t('Last steps')}</h2><ul>{state.payments.map(payment => <li key={payment.hash} className="ax-row"><Row payment={payment} /></li>)}</ul></>}
    </Screen>
  );
}

function Row({ payment: { kind, out, cents, xlm, state, at } }: { payment: RealPayment }) {
  const title: Text = kind === 'open' ? 'Account set up' : kind === 'buy' ? 'Euros bought' : kind === 'back' ? 'Euros changed back'
    : kind === 'finish' ? 'Sent to your exchange' : out ? 'Sent to your other account' : 'From your other account';
  const icon = kind === 'open' ? KeyRound : kind === 'buy' || kind === 'back' ? Repeat : out || kind === 'finish' ? ArrowUpRight : ArrowDownLeft;
  return <Line lead={<RoundIcon icon={icon} />} title={t(title)} detail={state === 'reserved' ? t('Still open') : state === 'confirmed' ? dateText(new Date(at), 'day') : t("Didn't go through")}
    end={<span className="font-bold tabular-nums">{kind === 'finish' ? xlmText(xlm) : cents ? money(cents) : ''}</span>} />;
}

export default RealMoney;
