
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { useAuth } from "@/contexts/AuthContext";
import { authenticatorFactorId, needsSecondStep } from "@/lib/auth/second-step";
import { isRecoveryCode, signInWithRecoveryCode } from "@/lib/auth/recovery-code";
import { serverText, t } from "@/lib/language";
import { consumeNextOr } from "@/lib/next-redirect";

export function useLogin() {
  const navigate = useNavigate();
  const { session } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  // Read from the session, so a reload in the middle of signing in still asks for the code.
  const showTwoFactor = needsSecondStep(session);
  const [showNumberAuth, setShowNumberAuth] = useState(false);
  const [twoFactorCode, setTwoFactorCode] = useState('');
  const [unconfirmed, setUnconfirmed] = useState(false);

  const handleFingerprint = async () => {
    if (!window.PublicKeyCredential) {
      toast.error(t('Your browser does not support fingerprint authentication'));
      return;
    }

    try {
      setIsLoading(true);
      toast.error(t('Fingerprint authentication coming soon'));
    } catch (error) {
      toast.error(t('Failed to authenticate with fingerprint'));
    } finally {
      setIsLoading(false);
    }
  };

  const handleNumberAuth = () => {
    setShowNumberAuth(true);
  };

  const handleNumberSubmit = async (_code: string) => {
    toast.error(t('Number authentication is unavailable. Sign in with email and password.'));
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsLoading(true);
    // Read now: once signed in, the guard moves on and the address no longer says it.
    const target = consumeNextOr("/dashboard");

    try {
      const { data, error } = await supabase.auth.signInWithPassword({
        email,
        password,
      });

      if (error?.code === 'email_not_confirmed') { setUnconfirmed(true); return; }
      if (error) throw error;

      if (data.user) {
        // The code screen takes over once the auth context has this session.
        if (needsSecondStep(data.session)) return;

        toast.success(t('Logged in successfully!'));
        navigate(target);
      }
    } catch (error) {
      toast.error(serverText(error, 'Failed to login'));
    } finally {
      setIsLoading(false);
    }
  };

  const handleTwoFactorSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsLoading(true);
    const target = consumeNextOr("/dashboard");

    try {
      if (isRecoveryCode(twoFactorCode)) {
        const result = await signInWithRecoveryCode(supabase, twoFactorCode);
        setTwoFactorCode('');
        if (result !== 'right') {
          toast.error(result === 'wrong' ? t('That recovery code is not right.') : t('Too many wrong codes. Try again tomorrow.'));
          return;
        }
        toast.success(t('Your recovery code worked. Sign-in codes are off now. Set them up again on your new phone.'), { duration: 10_000 });
        navigate(target);
        return;
      }

      const factorId = authenticatorFactorId(session);
      if (!factorId) {
        toast.error(t('This account needs a sign-in method the app does not support yet.'));
        return;
      }

      const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId, code: twoFactorCode });
      if (error) {
        setTwoFactorCode('');
        toast.error(error.code === 'mfa_verification_failed'
          ? t('That code is not right. Check your authenticator app and try again.')
          : t('We could not check your code. Please try again.'));
        return;
      }

      toast.success(t('Logged in successfully!'));
      navigate(target);
    } catch (error) {
      toast.error(t('We could not check your code. Please try again.'));
    } finally {
      setIsLoading(false);
    }
  };

  /** Leaves the code screen by ending the half-finished sign-in on this device only. */
  const cancelTwoFactor = async () => {
    setTwoFactorCode('');
    setPassword('');
    const { error } = await supabase.auth.signOut({ scope: 'local' });
    if (error) toast.error(t('Failed to sign out'));
  };

  return {
    email,
    setEmail,
    password,
    setPassword,
    isLoading,
    unconfirmed,
    setUnconfirmed,
    showTwoFactor,
    showNumberAuth,
    setShowNumberAuth,
    twoFactorCode,
    setTwoFactorCode,
    handleLogin,
    handleFingerprint,
    handleNumberAuth,
    handleNumberSubmit,
    handleTwoFactorSubmit,
    cancelTwoFactor
  };
}
