import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { AppButton, Note, Screen } from '@/components/app/ui';
import { useAuth } from '@/contexts/AuthContext';
import { supabase } from '@/integrations/supabase/client';
import { dateText, t } from '@/lib/language';

/** When the person asked for it, or null. */
function toMoment(data: unknown): string | null {
  if (data === null) return null;
  if (typeof data !== 'string' || Number.isNaN(Date.parse(data))) throw new Error('Account state unavailable');
  return data;
}

function saveFile(name: string, content: string) {
  const url = URL.createObjectURL(new Blob([content], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

function DownloadData() {
  const [busy, setBusy] = useState(false);
  const download = async () => {
    setBusy(true);
    try {
      const { data, error } = await supabase.rpc('my_data');
      if (error || !data) throw new Error('Data unavailable');
      saveFile('alprax-my-data.json', JSON.stringify(data, null, 2));
    } catch {
      toast.error(t("We couldn't get your data. Please try again."));
    } finally {
      setBusy(false);
    }
  };
  return <>
    <h2>{t('Download your data')}</h2>
    <p className="mt-1">{t('A file with what Alprax keeps about you, like your details, your people and your payments. Keep it somewhere safe.')}</p>
    <AppButton tone="secondary" className="mt-3" disabled={busy} onClick={() => void download()}>{busy ? t('Getting your data…') : t('Download')}</AppButton>
  </>;
}

function CloseAccount({ ownerId }: { ownerId: string }) {
  const queryClient = useQueryClient();
  const key = ['account-closing', ownerId];
  const closing = useQuery({
    queryKey: key,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('my_account_closing');
      if (error) throw new Error('Account state unavailable');
      return toMoment(data);
    },
  });
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  const ask = async (close: boolean) => {
    setBusy(true);
    try {
      const { data, error } = await supabase.rpc('close_my_account', { p_close: close });
      if (error) throw new Error('Account state unchanged');
      queryClient.setQueryData(key, toMoment(data));
      setSure(false);
    } catch {
      toast.error(t("That couldn't be saved. Please try again."));
    } finally {
      setBusy(false);
    }
  };

  return <>
    <h2 className="mt-8">{t('Close your account')}</h2>
    {closing.isPending ? <p role="status">{t('Loading…')}</p>
      : closing.isError ? <p role="alert">{t("We can't show this right now. Please try again in a moment.")}</p>
      : closing.data ? <>
        <Note role="status" title={t('You asked us to close it')} className="mt-2">{t('We got this on {date}. We close accounts by hand, so yours still works until then.', { date: dateText(new Date(closing.data), 'day') })}</Note>
        <AppButton className="mt-3" disabled={busy} onClick={() => void ask(false)}>{t('Keep my account')}</AppButton>
      </>
      : sure ? <>
        <Note title={t('Are you sure?')} className="mt-2">{t("Once it's closed, you can't sign in or get money any more, and we can't bring it back.")}</Note>
        <div className="mt-3 grid gap-3">
          <AppButton disabled={busy} onClick={() => setSure(false)}>{t('Keep my account')}</AppButton>
          <AppButton tone="secondary" disabled={busy} onClick={() => void ask(true)}>{t('Yes, close it')}</AppButton>
        </div>
      </>
      : <>
        <p className="mt-1">{t('First send any money you still have to someone else. We may have to keep records of past payments.')}</p>
        <AppButton tone="secondary" className="mt-3" onClick={() => setSure(true)}>{t('Close my account')}</AppButton>
      </>}
  </>;
}

const YourData = () => {
  const navigate = useNavigate();
  const { user } = useAuth();
  return (
    <Screen nav title={t('Your data and account')} onBack={() => navigate('/profile')}>
      <DownloadData />
      {user && <CloseAccount key={user.id} ownerId={user.id} />}
    </Screen>
  );
};

export default YourData;
