import { absoluteAppUrl } from '@/lib/app-base';
import { useEffect, useRef, useState } from "react";
import { Actions, AppButton, Screen, TextField } from '@/components/app/ui';
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";

interface ForgotPasswordFormProps {
  onBackToLogin: () => void;
}

export const ForgotPasswordForm = ({ onBackToLogin }: ForgotPasswordFormProps) => {
  const [email, setEmail] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [isSuccess, setIsSuccess] = useState(false);
  const [submittedEmail, setSubmittedEmail] = useState("");
  const pending = useRef(false);
  const generation = useRef(0);
  const active = useRef(true);

  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      generation.current += 1;
    };
  }, []);

  const goBack = () => {
    active.current = false;
    generation.current += 1;
    onBackToLogin();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!active.current || pending.current) return;
    pending.current = true;
    const attempt = generation.current;
    const requestedEmail = isSuccess ? submittedEmail : email;
    const isCurrent = () => active.current && generation.current === attempt;
    setIsLoading(true);

    try {
      const { error } = await supabase.auth.resetPasswordForEmail(requestedEmail, {
        redirectTo: absoluteAppUrl('/reset-password'),
      });

      if (error) {
        throw error;
      }

      if (!isCurrent()) return;
      setSubmittedEmail(requestedEmail);
      setIsSuccess(true);
      toast.success("Password reset link requested");
    } catch {
      if (isCurrent()) toast.error("Failed to send password reset email");
    } finally {
      pending.current = false;
      if (isCurrent()) setIsLoading(false);
    }
  };

  if (isSuccess) {
    return (
      <Screen key="sent" title="Check your email" onBack={() => setIsSuccess(false)}>
        <p>If <span className="font-bold [overflow-wrap:anywhere]">{submittedEmail}</span> has an Alprax account, a link is on its way. It can take a few minutes, so check your spam folder too.</p>
        <Actions>
          <AppButton onClick={goBack}>Back to sign in</AppButton>
          <AppButton tone="secondary" onClick={handleSubmit} disabled={isLoading}>{isLoading ? 'Sending...' : 'Send it again'}</AppButton>
        </Actions>
      </Screen>
    );
  }
  return (
    <Screen key="ask" title="Reset your password" sub="We'll email you a link." onBack={goBack}>
      <form onSubmit={handleSubmit}>
        <TextField label="Email you use for Alprax" type="email" placeholder="Enter your email" value={email} disabled={isLoading} onChange={event => setEmail(event.target.value)} autoComplete="email" required />
        <Actions>
          <AppButton type="submit" disabled={isLoading}>{isLoading ? 'Sending...' : 'Send the link'}</AppButton>
          <AppButton tone="secondary" onClick={goBack}>Back to sign in</AppButton>
        </Actions>
      </form>
    </Screen>
  );
};
