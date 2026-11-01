import { useLayoutEffect, useMemo, useReducer, useRef } from 'react';
import { absoluteAppUrl } from '@/lib/app-base';

import { motion } from "framer-motion";
import { useNavigate } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { UnifiedLayout } from "@/components/layout/UnifiedLayout";
import { LoginForm } from "@/components/auth/LoginForm";
import { TwoFactorForm } from "@/components/auth/TwoFactorForm";
import { NumberAuthForm } from "@/components/auth/NumberAuthForm";
import { useLogin } from "@/hooks/useLogin";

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
      toast.error('Please enter your email first');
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
      toast.success('If an account exists for this email, a password reset link has been requested.');
    } catch {
      if (committedResetScope.current === resetScope) toast.error('Failed to send password reset email');
    } finally {
      if (pendingReset.current === request) pendingReset.current = null;
    }
  };
  if (loginHook.showTwoFactor) {
    return (
      <UnifiedLayout 
        showBackButton 
        onBack={() => { invalidateReset(); window.history.back(); }}
        title="Two-Factor Authentication"
        subtitle="Enter your 6-digit verification code"
      >
        <div className="max-w-md mx-auto">
          <div className="glass-card modern-shadow p-8">
            <TwoFactorForm
              twoFactorCode={loginHook.twoFactorCode}
              setTwoFactorCode={loginHook.setTwoFactorCode}
              isLoading={loginHook.isLoading}
              onSubmit={loginHook.handleTwoFactorSubmit}
            />
          </div>
        </div>
      </UnifiedLayout>
    );
  }

  if (loginHook.showNumberAuth) {
    return (
      <UnifiedLayout 
        showBackButton 
        onBack={() => { invalidateReset(); loginHook.setShowNumberAuth(false); }}
        title="Number Authentication"
        subtitle="Number authentication is unavailable"
      >
        <div className="max-w-md mx-auto">
          <div className="glass-card modern-shadow p-8">
            <NumberAuthForm
              onSubmit={loginHook.handleNumberSubmit}
              onBack={() => { invalidateReset(); loginHook.setShowNumberAuth(false); }}
              isLoading={loginHook.isLoading}
            />
          </div>
        </div>
      </UnifiedLayout>
    );
  }

  return (
    <UnifiedLayout 
      showBackButton 
      onBack={() => { invalidateReset(); navigate('/welcome'); }}
      title="Sign In"
      subtitle="Welcome back to Alprax Flow"
      className="login-centered"
    >
      <div className="max-w-md mx-auto">
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          className="glass-card modern-shadow p-8"
        >
          <LoginForm
            email={loginHook.email}
            setEmail={handleEmailChange}
            password={loginHook.password}
            setPassword={loginHook.setPassword}
            isLoading={loginHook.isLoading}
            onSubmit={loginHook.handleLogin}
            onFingerprint={async () => { invalidateReset(); await loginHook.handleFingerprint(); }}
            onNumberAuth={() => { invalidateReset(); loginHook.handleNumberAuth(); }}
            onForgotPassword={handleForgotPassword}
          />
        </motion.div>
      </div>
    </UnifiedLayout>
  );
};

export default Login;
