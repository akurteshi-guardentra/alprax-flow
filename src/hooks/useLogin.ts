
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { useAuth } from "@/contexts/AuthContext";
import { authenticatorFactorId, needsSecondStep } from "@/lib/auth/second-step";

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

  const handleFingerprint = async () => {
    if (!window.PublicKeyCredential) {
      toast.error('Your browser does not support fingerprint authentication');
      return;
    }

    try {
      setIsLoading(true);
      toast.error('Fingerprint authentication coming soon');
    } catch (error) {
      toast.error('Failed to authenticate with fingerprint');
    } finally {
      setIsLoading(false);
    }
  };

  const handleNumberAuth = () => {
    setShowNumberAuth(true);
  };

  const handleNumberSubmit = async (_code: string) => {
    toast.error('Number authentication is unavailable. Sign in with email and password.');
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsLoading(true);

    try {
      const { data, error } = await supabase.auth.signInWithPassword({
        email,
        password,
      });

      if (error) throw error;

      if (data.user) {
        // The code screen takes over once the auth context has this session.
        if (needsSecondStep(data.session)) return;

        toast.success('Logged in successfully!');
        navigate((await import("@/lib/next-redirect")).consumeNextOr("/dashboard"));
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to login');
    } finally {
      setIsLoading(false);
    }
  };

  const handleTwoFactorSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsLoading(true);

    try {
      const factorId = authenticatorFactorId(session);
      if (!factorId) {
        toast.error('This account needs a sign-in method the app does not support yet.');
        return;
      }

      const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId, code: twoFactorCode });
      if (error) {
        setTwoFactorCode('');
        toast.error(error.code === 'mfa_verification_failed'
          ? 'That code is not right. Check your authenticator app and try again.'
          : 'We could not check your code. Please try again.');
        return;
      }

      toast.success('Logged in successfully!');
      navigate((await import("@/lib/next-redirect")).consumeNextOr("/dashboard"));
    } catch (error) {
      toast.error('We could not check your code. Please try again.');
    } finally {
      setIsLoading(false);
    }
  };

  /** Leaves the code screen by ending the half-finished sign-in on this device only. */
  const cancelTwoFactor = async () => {
    setTwoFactorCode('');
    setPassword('');
    const { error } = await supabase.auth.signOut({ scope: 'local' });
    if (error) toast.error('Failed to sign out');
  };

  return {
    email,
    setEmail,
    password,
    setPassword,
    isLoading,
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
