import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { loadAgain } from '@/app-pages';
import { useAuth } from '@/contexts/AuthContext';
import { useStellarAccount } from '@/hooks/useStellarAccount';
import { useUserAccount } from '@/hooks/useUserAccount';
import { t } from '@/lib/language';
import { formatMoney } from '@/lib/transfer-display';
import { TOP_UP } from '@/services/stellar/top-up';
import { Actions, AppButton, Note } from './ui';

/** While Alprax is being tested, nobody gets stuck without test money. */
export function MoreTestMoney() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const { publicKey } = useStellarAccount();
  const { account } = useUserAccount();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const little = !!user && !!publicKey && !!account && account.balance < TOP_UP.below;
  const below = formatMoney(TOP_UP.below, 'EUR'), to = formatMoney(TOP_UP.to, 'EUR');

  const get = async () => {
    if (!little || busy) return;
    setBusy(true);
    setFailed(false);
    try {
      const { browserEuros } = await import('@/services/stellar/euro-client').catch(loadAgain);
      const reason = await browserEuros().topUp(user.id, publicKey);
      // 'enough': it came in another tab, or somebody sent them money.
      if (reason && reason !== 'enough') throw new Error(reason);
      // Waits for the new balance. Home would show the old one meanwhile, because leaving this page cuts the reading off.
      await Promise.all(['user-account', 'transaction-history', 'stellar'].map(name => queryClient.invalidateQueries({ queryKey: [name] })));
      toast.success(t('Your test money is here'));
      navigate('/dashboard');
    } catch {
      setBusy(false);
      setFailed(true);
    }
  };

  return <>
    {failed ? <Note role="alert" title={t("That didn't work")} className="mt-3">{t('You got no test money. Please try again in a moment.')}</Note>
      : <Note role="status" title={t('Alprax is still being tested')} className="mt-3">{t('Once you have less than {below}, you can fill your account up to {to} of test money here.', { below, to })}</Note>}
    <Actions>
      {little ? <AppButton disabled={busy} onClick={() => void get()}>{busy ? t('One moment…') : t('Get more test money')}</AppButton>
        : <AppButton onClick={() => navigate('/dashboard')}>{t('Go to Home')}</AppButton>}
    </Actions>
  </>;
}
