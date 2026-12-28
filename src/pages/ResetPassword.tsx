import { useLayoutEffect, useState, useSyncExternalStore, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { Actions, AppButton } from '@/components/app/ui';
import { LoginContainer } from '@/components/auth/LoginContainer';
import { ResetPasswordForm } from '@/components/auth/ResetPasswordForm';
import { TwoFactorForm } from '@/components/auth/TwoFactorForm';
import { passwordRecovery } from '@/integrations/supabase/client';
import { isRecoveryCode } from '@/lib/auth/recovery-code';
import type { RecoveryLease } from '@/lib/auth/password-recovery';
import { t } from '@/lib/language';
import { toast } from 'sonner';

export default function ResetPassword() {
  const navigate = useNavigate();
  const state = useSyncExternalStore(passwordRecovery.subscribe, passwordRecovery.getSnapshot);
  const [lease, setLease] = useState<{ generation: number; value: RecoveryLease } | null>(null);
  useLayoutEffect(() => {
    const value = passwordRecovery.acquire();
    setLease({ generation: state.generation, value });
    return () => value.release();
  }, [state.generation]);
  const active = lease?.generation === state.generation ? lease.value : null;
  const asking = (state.status === 'code' || state.status === 'verifying') && !!active;
  const [code, setCode] = useState('');
  const submitCode = async (event: FormEvent) => {
    event.preventDefault();
    const accepted = await active?.verifyCode(code);
    setCode('');
    if (accepted === false && passwordRecovery.getSnapshot().status === 'code') {
      toast.error(isRecoveryCode(code) ? t('That recovery code is not right.') : t("That code didn't work. Check your sign-in app and try again."));
    }
  };
  const choosing = (state.status === 'ready' || state.status === 'updating') && !!active;
  return (
    <LoginContainer title={choosing ? t('Choose a new password') : asking ? t('Enter your code') : t('Reset your password')} onBack={() => navigate('/login')}>
      {choosing && active ? (
        <ResetPasswordForm key={state.generation} onSubmitPassword={password => active.submit(password)} />
      ) : asking ? (
        <TwoFactorForm twoFactorCode={code} setTwoFactorCode={setCode} isLoading={state.status === 'verifying'} onSubmit={submitCode} />
      ) : state.status === 'checking' || state.status === 'captured' ? (
        <p role="status">{t('Checking your password reset link...')}</p>
      ) : state.status === 'success' ? <>
        <div role="status">
          <h2>{t('Password updated')}</h2>
          <p className="mt-1">{t('Your password has been updated.')}</p>
        </div>
        <Actions><AppButton onClick={() => navigate('/dashboard')}>{t('Continue')}</AppButton></Actions>
      </> : <>
        <div role="status">
          <h2>{t('Password reset link required')}</h2>
          <p className="mt-1">{t('Open the newest link we emailed you. If it no longer works, ask for a new one.')}</p>
        </div>
        <Actions>
          <AppButton onClick={() => navigate('/forgot-password')}>{t('Email me a new link')}</AppButton>
          <AppButton tone="secondary" onClick={() => navigate('/login')}>{t('Back to sign in')}</AppButton>
        </Actions>
      </>}
    </LoginContainer>
  );
}
