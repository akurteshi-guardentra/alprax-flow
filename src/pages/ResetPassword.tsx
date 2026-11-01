import { useLayoutEffect, useState, useSyncExternalStore } from 'react';
import { useNavigate } from 'react-router-dom';
import { LoginContainer } from '@/components/auth/LoginContainer';
import { ResetPasswordForm } from '@/components/auth/ResetPasswordForm';
import { passwordRecovery } from '@/integrations/supabase/client';
import type { RecoveryLease } from '@/lib/auth/password-recovery';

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
  return (
    <LoginContainer onBack={() => navigate('/login')}>
      {(state.status === 'ready' || state.status === 'updating') && active ? (
        <ResetPasswordForm key={state.generation} onSubmitPassword={password => active.submit(password)} />
      ) : state.status === 'checking' || state.status === 'captured' ? (
        <p role="status">Checking your password reset link...</p>
      ) : state.status === 'success' ? (
        <div role="status">
          <h2>Password updated</h2>
          <p>Your password has been updated.</p>
          <button type="button" onClick={() => navigate('/dashboard')}>Continue</button>
        </div>
      ) : (
        <div role="status">
          <h2>Password reset link required</h2>
          <p>Open a fresh password reset link from your email. A normal signed-in session cannot open this form.</p>
          <button type="button" onClick={() => navigate('/login')}>Back to sign in</button>
        </div>
      )}
    </LoginContainer>
  );
}
