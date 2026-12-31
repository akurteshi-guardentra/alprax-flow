import { useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { Actions, AppButton, Screen, TextLink } from '@/components/app/ui';
import { supabase } from '@/integrations/supabase/client';
import { t } from '@/lib/language';

/**
 * Asks once for each version of the terms, before the first private page. That
 * covers new accounts right after sign-up, and accounts made by hand.
 */
export function TermsGate({ ownerId, version, children }: { ownerId: string; version: string; children: ReactNode }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  const key = ['agreed-terms', ownerId];
  const terms = useQuery({
    queryKey: key,
    staleTime: Infinity,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('my_agreed_terms');
      if (error || !Array.isArray(data)) throw new Error('Terms unavailable');
      return data;
    },
  });
  if (terms.data?.includes(version)) return <>{children}</>;

  const agree = async () => {
    setBusy(true);
    try {
      const { error } = await supabase.rpc('agree_to_terms', { p_version: version });
      if (error) throw new Error('Not saved');
      queryClient.setQueryData(key, [...(terms.data ?? []), version]);
    } catch {
      toast.error(t("That couldn't be saved. Please try again."));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Screen title={t('Before you start')}>
      {terms.isPending ? <p role="status">{t('Loading…')}</p>
        : terms.isError ? <>
          <p role="alert">{t("We can't show this right now. Please try again in a moment.")}</p>
          <Actions><AppButton disabled={terms.isFetching} onClick={() => void terms.refetch()}>{t('Try again')}</AppButton></Actions>
        </>
        : <>
          <p>{t('Please read our terms. Everything in Alprax is test money for now, without any value.')}</p>
          <TextLink className="block" onClick={() => navigate('/terms')}>{t('Read the terms')}</TextLink>
          <TextLink className="block" onClick={() => navigate('/privacy')}>{t('How we treat your data')}</TextLink>
          <label className="mt-3 flex min-h-11 items-center gap-3 font-semibold">
            <input type="checkbox" className="h-6 w-6 shrink-0 text-app-link accent-current" checked={agreed} onChange={event => setAgreed(event.target.checked)} />
            {t('I am 18 or older and agree to the terms.')}
          </label>
          <Actions>
            <AppButton disabled={!agreed || busy} onClick={() => void agree()}>{t('Continue')}</AppButton>
            <TextLink onClick={() => navigate('/profile/data')}>{t('Get your data or close your account')}</TextLink>
          </Actions>
        </>}
    </Screen>
  );
}
