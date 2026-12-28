import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { CodeImage } from '@/components/app/CodeImage';
import { Actions, AppButton, Screen, TextField } from '@/components/app/ui';
import { useAuth } from '@/contexts/AuthContext';
import { useUsername } from '@/hooks/useUsername';
import { useStellarAccount } from '@/hooks/useStellarAccount';
import { cleanAmount, toCents, typedAmount } from '@/lib/amount';
import { payLink } from '@/lib/pay-link';
import { copyText, shareText } from '@/lib/share';
import { decimalMark, formatMoney } from '@/lib/transfer-display';
import { t } from '@/lib/language';

const ReceiveMoney = () => {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { publicKey, isLoading, accountsUnavailable } = useStellarAccount();
  const { username, failed } = useUsername();
  const email = user?.email;
  // The username keeps the email private, so wait until it's known whether there is one.
  const known = username !== undefined || failed;
  const handle = username ? `@${username}` : email;
  const first: unknown = user?.user_metadata?.first_name, last: unknown = user?.user_metadata?.last_name;
  const name = [first, last].filter(part => typeof part === 'string' && part).join(' ');
  const [asking, setAsking] = useState(false);
  const [amount, setAmount] = useState('');
  const cents = toCents(amount);
  const link = handle ? payLink(handle, cents ? amount : '') : '';
  const change = (typed: string) => {
    const next = cleanAmount(typed);
    if (next === '' || typedAmount.test(next)) setAmount(next);
  };
  const ready = !!publicKey && !!handle && known;

  if (ready && asking) {
    return (
      <Screen key="ask" title={t('How much?')} onBack={() => { setAmount(''); setAsking(false); }}>
        <form onSubmit={event => { event.preventDefault(); if (cents) setAsking(false); }}>
          <TextField autoFocus label={t('Amount in euros')} hint={t('They see it filled in and can still change it.')} inputMode="decimal" autoComplete="off" placeholder="0" value={amount.replace('.', decimalMark())} onChange={event => change(event.target.value)} />
          <Actions><AppButton type="submit" disabled={!cents}>{t('Show my code')}</AppButton></Actions>
        </form>
      </Screen>
    );
  }
  return (
    <Screen key="code" title={t('Get money')} sub={<span className="ax-spare">{t('From anyone on Alprax.')}</span>} onBack={() => navigate('/dashboard')}>
      {!ready ? (
        (isLoading && !publicKey) || (publicKey && email && !known) ? <p role="status">{t('Loading your code…')}</p>
          : accountsUnavailable || !email ? <p role="alert">{t("We can't show your code right now. Please try again in a moment.")}</p>
          : <>
            <p>{t("Your account isn't ready to get money yet. Finish setting it up first.")}</p>
            <Actions><AppButton onClick={() => navigate('/dashboard')}>{t('Go to Home')}</AppButton></Actions>
          </>
      ) : <>
        <CodeImage value={link} label={t('Your code')} />
        <div className="mt-3 text-center">
          {name && <p className="text-lg font-bold [overflow-wrap:anywhere]">{name}</p>}
          <p className="[overflow-wrap:anywhere]">{handle}</p>
          {cents > 0 && <p role="status" className="font-bold">{t('Asks for {amount}', { amount: formatMoney(cents / 100, 'EUR') })}</p>}
          <p className="mt-2 text-[15px] text-app-muted">{username ? t('They scan this code, open your link or type your username. Your email stays private.') : t('They scan this code or open your link. Both show your email, so share them only with people you know.')} {t('Test money only for now.')}</p>
        </div>
        <Actions>
          <AppButton onClick={() => void shareText(t('Send me money with Alprax'), link, t('Link copied'))}>{t('Share my link')}</AppButton>
          <div className="grid grid-cols-2 gap-3">
            <AppButton tone="secondary" className="!px-3 !text-[15px]" onClick={() => void copyText(handle, username ? t('Username copied') : t('Email copied'))}>{username ? t('Copy my username') : t('Copy my email')}</AppButton>
            <AppButton tone="secondary" className="!px-3 !text-[15px]" onClick={() => cents ? setAmount('') : setAsking(true)}>{cents ? t('No set amount') : t('Set an amount')}</AppButton>
          </div>
        </Actions>
      </>}
    </Screen>
  );
};

export default ReceiveMoney;
