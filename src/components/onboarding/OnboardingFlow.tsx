import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Check } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { Actions, AppButton, Line, RoundIcon, Screen, StepNumber } from '@/components/app/ui';
import { useAuth } from '@/contexts/AuthContext';
import { testIdCheckOpen } from '@/hooks/useIdentityCheck';
import { AbstractAccountService } from '@/services/account/AbstractAccountService';
import { supabase } from '@/integrations/supabase/client';
import { t } from '@/lib/language';

interface OnboardingFlowProps {
  onComplete: () => void;
}

/** First visit: gets the account ready to hold money, and says what comes next. */
export function OnboardingFlow({ onComplete }: OnboardingFlowProps) {
  const { user, loading } = useAuth();
  const navigate = useNavigate();
  const ownerId = loading ? null : user?.id ?? null;
  const scope = useMemo(() => ({ ownerId }), [ownerId]);
  const committed = useRef<typeof scope | null>(null);
  const pending = useRef<typeof scope | null>(null);
  const [step, setStep] = useState<'start' | 'working' | 'ready' | 'failed'>('start');
  useLayoutEffect(() => {
    committed.current = scope;
    setStep('start');
    return () => { committed.current = null; };
  }, [scope]);
  const isCurrent = () => !!scope.ownerId && committed.current === scope;

  const getReady = async () => {
    if (!isCurrent() || pending.current === scope) return;
    pending.current = scope;
    setStep('working');
    try {
      const { data: { user: verified }, error: authError } = await supabase.auth.getUser();
      if (!isCurrent() || authError || !verified || verified.id !== scope.ownerId) throw new Error('User not authenticated');
      const ready = await AbstractAccountService.isReady(verified.id);
      if (!isCurrent()) return;
      if (!ready) {
        try { await AbstractAccountService.createAccount(verified.id, isCurrent); }
        catch (error) {
          // The account can be complete while its balance or the exchange rate is unavailable.
          if (!isCurrent() || !await AbstractAccountService.isReady(verified.id)) throw error;
        }
        if (!isCurrent()) return;
      }
      setStep('ready');
      toast.success(t('Your account is ready'));
    } catch {
      if (!isCurrent()) return;
      setStep('failed');
      toast.error(t("We couldn't finish setting up your account"));
    } finally {
      if (pending.current === scope) pending.current = null;
    }
  };
  const leave = () => { if (isCurrent() && pending.current !== scope) onComplete(); };

  if (step === 'failed') {
    return (
      <Screen key="failed" title={t("Your account isn't ready yet")}>
        <p role="status">{t("We couldn't finish setting it up. You don't need to sign up again, and anything already set up has been kept. Try once more, or come back later.")}</p>
        <Actions>
          <AppButton onClick={() => void getReady()}>{t('Try again')}</AppButton>
          <AppButton tone="secondary" onClick={leave}>{t('Go to Home')}</AppButton>
        </Actions>
      </Screen>
    );
  }
  const idCheckOpen = testIdCheckOpen();
  const ready = step === 'ready', working = step === 'working';
  const firstName: unknown = user?.user_metadata?.first_name;
  const done = <RoundIcon done icon={Check} />;
  return (
    <Screen key="welcome" title={typeof firstName === 'string' && firstName ? t('Welcome, {name}', { name: firstName }) : t('Welcome')} sub={ready ? t('Your account is ready.') : t('One more step to get your account ready.')}>
      <ol>
        <li className="flex items-center gap-3.5 py-2"><Line lead={done} title={t('Create your account')} detail={t('Done')} /></li>
        <li className="flex items-center gap-3.5 py-2"><Line lead={ready ? done : <StepNumber>2</StepNumber>} title={t('Get it ready for money')} detail={ready ? t('Done') : t('It takes a moment')} /></li>
        <li className="flex items-center gap-3.5 py-2"><Line lead={<StepNumber>3</StepNumber>} title={t('Confirm who you are')} detail={idCheckOpen ? t('With your passport or ID card. You need this before you can send money.') : t("Later, with your passport or ID card. This isn't open yet.")} /></li>
      </ol>
      <Actions>
        {ready ? <>
          {idCheckOpen && <AppButton onClick={() => { leave(); navigate('/kyc'); }}>{t('Go to the ID check')}</AppButton>}
          <AppButton tone={idCheckOpen ? 'secondary' : 'primary'} onClick={leave}>{t('Go to Home')}</AppButton>
        </> : <>
          <AppButton disabled={working} onClick={() => void getReady()}>{working ? t('Getting it ready…') : t('Get my account ready')}</AppButton>
          <AppButton tone="secondary" disabled={working} onClick={leave}>{t('Look around first')}</AppButton>
        </>}
      </Actions>
    </Screen>
  );
}
