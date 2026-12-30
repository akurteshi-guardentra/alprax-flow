import { useState } from 'react';
import { Bot } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { AppButton, Line, RoundIcon, Screen, StepNumber, TextLink } from '@/components/app/ui';
import { useAuth } from '@/contexts/AuthContext';
import { assistantAddress, disconnectAssistant, readAssistants, type ConnectedAssistant } from '@/lib/assistants';
import { dateText, t } from '@/lib/language';
import { copyText } from '@/lib/share';
import { assistantName } from '../../supabase/functions/_shared/assistants';

/** Which AI assistants can read this account, and how to connect one. */
const Assistants = () => {
  const navigate = useNavigate();
  const { user } = useAuth();
  const connected = useQuery({ queryKey: ['assistants', user?.id], enabled: !!user?.id, queryFn: readAssistants, staleTime: 0 });
  const [stopping, setStopping] = useState<string | null>(null);

  const stop = async ({ assistant }: ConnectedAssistant) => {
    if (stopping) return;
    setStopping(assistant);
    try {
      await disconnectAssistant(assistant);
      toast.success(t('{name} can no longer read your account', { name: assistantName[assistant] }));
      await connected.refetch();
    } catch {
      toast.error(t("That couldn't be saved. Please try again."));
    } finally {
      setStopping(null);
    }
  };

  return (
    <Screen nav title={t('AI assistants')} sub={t('Let Claude or ChatGPT answer questions about your account. It can only read.')} onBack={() => navigate('/profile')}>
      {connected.isPending ? <p role="status">{t('Loading…')}</p>
        : connected.isError ? <p role="alert">{t("We can't show this right now. Please try again in a moment.")} <TextLink onClick={() => void connected.refetch()}>{t('Try again')}</TextLink></p>
        : connected.data.length > 0 && <>
          <h2>{t('Connected')}</h2>
          <ul className="mb-5">{connected.data.map(one => (
            <li key={one.assistant} className="flex items-center gap-3.5 py-2.5">
              <Line lead={<RoundIcon icon={Bot} />} title={assistantName[one.assistant]}
                detail={one.used_at ? t('Last read on {date}', { date: dateText(new Date(one.used_at), 'time') }) : t("Hasn't read anything yet")}
                end={<TextLink aria-label={t('Disconnect {name}', { name: assistantName[one.assistant] })} disabled={stopping !== null} onClick={() => void stop(one)}>{t('Disconnect')}</TextLink>} />
            </li>
          ))}</ul>
        </>}
      <h2>{t('Connect one')}</h2>
      <ol>
        <li className="flex items-center gap-3.5 py-2.5"><Line lead={<StepNumber>1</StepNumber>} title={t('Copy this address')} detail={assistantAddress} /></li>
        <li className="flex items-center gap-3.5 py-2.5"><Line lead={<StepNumber>2</StepNumber>} title={t('Add it in your assistant')} detail={t('In Claude: Customize, Connectors, Add custom connector. In ChatGPT: turn on developer mode in the settings, then add an app. Not every ChatGPT plan has this.')} /></li>
        <li className="flex items-center gap-3.5 py-2.5"><Line lead={<StepNumber>3</StepNumber>} title={t('Say yes in Alprax')} detail={t('Alprax opens and asks you first')} /></li>
      </ol>
      <AppButton className="mt-3" onClick={() => void copyText(assistantAddress, t('Address copied'))}>{t('Copy the address')}</AppButton>
      <p className="mt-4 text-[15px] text-app-muted">{t('An assistant can be wrong. For anything about money, trust what Alprax itself shows.')}</p>
    </Screen>
  );
};

export default Assistants;
