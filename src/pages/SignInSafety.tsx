import { useRef, useState } from 'react';
import { ChevronRight, Fingerprint, IdCard, Lock, LogOut, Smartphone } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { AppButton, Line, RoundIcon, Screen } from '@/components/app/ui';
import { useAuth } from '@/contexts/AuthContext';
import { supabase } from '@/integrations/supabase/client';
import { absoluteAppUrl } from '@/lib/app-base';
import { t } from '@/lib/language';
import { setAppLock, useAppLockOn } from '@/lib/native/app-lock';
import { isNativeApp } from '@/lib/native/platform';

const SignInSafety = () => {
  const navigate = useNavigate();
  const { user, signOut } = useAuth();
  const email = user?.email;
  const [state, setState] = useState<'idle' | 'sending' | 'sent'>('idle');
  const busy = useRef(false);
  const lockOn = useAppLockOn();

  // A new password always goes through the email link; being signed in is not enough.
  const askForLink = async () => {
    if (!email || busy.current) return;
    busy.current = true;
    setState('sending');
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: absoluteAppUrl('/reset-password') });
      if (error) throw error;
      setState('sent');
    } catch {
      setState('idle');
      toast.error(t("We couldn't send the link. Please try again."));
    } finally {
      busy.current = false;
    }
  };

  const changeLock = async () => {
    try {
      if (await setAppLock(!lockOn) === 'no-screen-lock') toast.info(t('First set a screen lock in the settings of your phone.'));
    } catch {
      toast.error(t("The app lock couldn't be changed. Please try again."));
    }
  };

  const next = <ChevronRight aria-hidden className="h-5 w-5 text-app-muted" />;
  return (
    <Screen nav title={t('Sign-in and safety')} onBack={() => navigate('/profile')}>
      <div className="flex items-center gap-3.5 py-2">
        <Line lead={<RoundIcon icon={Lock} />} title={t('Password')} detail={state === 'sent' ? t('A link is on its way to {email}', { email: email ?? '' }) : t("We'll email you a link to change it")} />
      </div>
      <AppButton tone="secondary" className="mb-4 mt-2" disabled={!email || state !== 'idle'} onClick={() => void askForLink()}>
        {state === 'sent' ? t('Check your email') : state === 'sending' ? t('Sending…') : t('Email me the link')}
      </AppButton>
      <button type="button" className="ax-row" onClick={() => navigate('/setup-2fa')}><Line lead={<RoundIcon icon={Smartphone} />} title={t('Sign-in codes')} detail={t('Ask for a code from your app')} end={next} /></button>
      {isNativeApp() && <button type="button" role="switch" aria-checked={lockOn} className="ax-row" onClick={() => void changeLock()}>
        <Line lead={<RoundIcon icon={Fingerprint} />} title={t('App lock')} detail={t('Ask for your fingerprint, face or phone code')} end={<span className="font-semibold text-app-muted">{lockOn ? t('On') : t('Off')}</span>} />
      </button>}
      <button type="button" className="ax-row" onClick={() => navigate('/kyc')}><Line lead={<RoundIcon icon={IdCard} />} title={t('ID check')} detail={t('Confirm who you are')} end={next} /></button>
      <button type="button" className="ax-row" onClick={() => void signOut(true)}><Line lead={<RoundIcon icon={LogOut} />} title={t('Sign out everywhere')} detail={t('Every phone and computer, also this one')} /></button>
    </Screen>
  );
};

export default SignInSafety;
