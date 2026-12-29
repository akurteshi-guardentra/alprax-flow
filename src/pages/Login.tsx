import { useLayoutEffect, useMemo, useReducer, useRef, type ReactNode } from 'react';
import { absoluteAppUrl } from '@/lib/app-base';

import { useNavigate } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { Screen } from "@/components/app/ui";
import { getNextParam, withNext } from "@/lib/next-redirect";
import { LoginForm } from "@/components/auth/LoginForm";
import { TwoFactorForm } from "@/components/auth/TwoFactorForm";
import { ConfirmEmail } from "@/components/auth/ConfirmEmail";
import { NumberAuthForm } from "@/components/auth/NumberAuthForm";
import { useLogin } from "@/hooks/useLogin";
import { t } from "@/lib/language";

const Login = () => {
  const navigate = useNavigate();
  const loginHook = useLogin();

  const [resetGeneration, advanceResetGeneration] = useReducer((value: number) => value + 1, 0);
  const resetScope = useMemo(() => ({
    email: loginHook.email,
    eligible: !loginHook.showTwoFactor && !loginHook.showNumberAuth && !loginHook.isLoading,
    generation: resetGeneration,
  }), [loginHook.email, loginHook.showTwoFactor, loginHook.showNumberAuth, loginHook.isLoading, resetGeneration]);
  const committedResetScope = useRef<typeof resetScope | null>(null);
  const pendingReset = useRef<object | null>(null);
  useLayoutEffect(() => {
    committedResetScope.current = resetScope;
    return () => { committedResetScope.current = null; };
  }, [resetScope]);

  const invalidateReset = () => {
    committedResetScope.current = null;
    advanceResetGeneration();
  };
  const handleEmailChange = (email: string) => {
    // Invalidate immediately, including A -> B -> A edits batched into one render.
    invalidateReset();
    loginHook.setEmail(email);
  };
  const handleForgotPassword = async () => {
    if (committedResetScope.current !== resetScope || !resetScope.eligible || pendingReset.current) return;
    const email = resetScope.email.trim();
    if (!email) {
      const next = getNextParam();
      navigate(next ? withNext('/forgot-password', next) : '/forgot-password');
      return;
    }
    const request = {};
    pendingReset.current = request;
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(email, {
        redirectTo: absoluteAppUrl('/reset-password'),
      });
      if (committedResetScope.current !== resetScope) return;
      if (error) throw error;
      toast.success(t('If an account exists for this email, a password reset link has been requested.'));
    } catch {
      if (committedResetScope.current === resetScope) toast.error(t('Failed to send password reset email'));
    } finally {
      if (pendingReset.current === request) pendingReset.current = null;
    }
  };
  if (loginHook.showTwoFactor) {
    return (
      <LoginScreen key="code" title={t('Enter your code')} sub={t("It's in your sign-in app.")} onBack={() => { invalidateReset(); void loginHook.cancelTwoFactor(); }}>
        <TwoFactorForm
          twoFactorCode={loginHook.twoFactorCode}
          setTwoFactorCode={loginHook.setTwoFactorCode}
          isLoading={loginHook.isLoading}
          onSubmit={loginHook.handleTwoFactorSubmit}
        />
      </LoginScreen>
    );
  }

  if (loginHook.unconfirmed) {
    return <ConfirmEmail email={loginHook.email.trim()} onBack={() => { invalidateReset(); loginHook.setUnconfirmed(false); }} />;
  }

  if (loginHook.showNumberAuth) {
    const back = () => { invalidateReset(); loginHook.setShowNumberAuth(false); };
    return (
      <LoginScreen key="number" title={t('Sign in')} onBack={back}>
        <NumberAuthForm onSubmit={loginHook.handleNumberSubmit} onBack={back} isLoading={loginHook.isLoading} />
      </LoginScreen>
    );
  }

  return (
    <LoginScreen key="login" title={t('Welcome back')} sub={t('Sign in to Alprax.')} onBack={() => { invalidateReset(); navigate('/welcome'); }}>
      <LoginForm
        email={loginHook.email}
        setEmail={handleEmailChange}
        password={loginHook.password}
        setPassword={loginHook.setPassword}
        isLoading={loginHook.isLoading}
        onSubmit={loginHook.handleLogin}
        onForgotPassword={handleForgotPassword}
      />
    </LoginScreen>
  );
};

function LoginScreen({ title, sub, onBack, children }: { title: string; sub?: string; onBack: () => void; children: ReactNode }) {
  return <Screen title={title} sub={sub} onBack={onBack}>{children}</Screen>;
}

export default Login;
