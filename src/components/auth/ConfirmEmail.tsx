import { useState } from 'react';
import { toast } from 'sonner';
import { Actions, AppButton, Screen } from '@/components/app/ui';
import { supabase } from '@/integrations/supabase/client';
import { serverText, t, withParts } from '@/lib/language';
import { afterConfirming } from '@/lib/next-redirect';

/** Between signing up and signing in: the email still has to be confirmed. */
export function ConfirmEmail({ email, onBack }: { email: string; onBack: () => void }) {
  const [busy, setBusy] = useState(false);
  const again = async () => {
    setBusy(true);
    try {
      const { error } = await supabase.auth.resend({ type: 'signup', email, options: { emailRedirectTo: afterConfirming() } });
      if (error) throw error;
      toast.success(t('We sent you a new link'));
    } catch (error) {
      toast.error(serverText(error, "We couldn't send the link. Please try again."));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Screen key="confirm" title={t('Check your email')} onBack={onBack}>
      <p>{withParts('We sent a link to {email}. Open it to confirm your email, then you can sign in. It can take a few minutes, so check your spam folder too.', { email: <span className="font-bold [overflow-wrap:anywhere]">{email}</span> })}</p>
      <Actions>
        <AppButton onClick={onBack}>{t('Back to sign in')}</AppButton>
        <AppButton tone="secondary" disabled={busy} onClick={() => void again()}>{busy ? t('Sending...') : t('Send it again')}</AppButton>
      </Actions>
    </Screen>
  );
}
