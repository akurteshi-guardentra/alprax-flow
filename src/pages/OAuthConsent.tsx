import { useRef, useState } from 'react';
import { Eye, Lock } from 'lucide-react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Actions, AppButton, Line, Note, RoundIcon, Screen } from '@/components/app/ui';
import { useAuth } from '@/contexts/AuthContext';
import { supabase } from '@/integrations/supabase/client';
import { answerAddress, assistantsSite, readRequest } from '@/lib/assistants';
import { t } from '@/lib/language';
import { assistantMaker, assistantName } from '../../supabase/functions/_shared/assistants';

/** An AI assistant sends people here to ask if it may read their account. */
const OAuthConsent = ({ leave = (address: string) => window.location.assign(address) }: { leave?: (address: string) => void }) => {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { search } = useLocation();
  const [state, setState] = useState<'asking' | 'busy' | 'failed'>('asking');
  const busy = useRef(false);
  const request = readRequest(search);

  if (!request || !assistantsSite) {
    return (
      <Screen title={t("This request doesn't work")}>
        <p role="alert">{t('Nothing was shared. Start again in your assistant, or look in your profile under {name}.', { name: t('AI assistants') })}</p>
        <Actions><AppButton onClick={() => navigate('/dashboard')}>{t('Go to Home')}</AppButton></Actions>
      </Screen>
    );
  }
  const name = assistantName[request.who];

  const allow = async () => {
    if (busy.current) return;
    busy.current = true;
    setState('busy');
    try {
      const { data, error } = await supabase.rpc('approve_assistant', { p_address: request.address, p_challenge: request.challenge });
      if (error || typeof data !== 'string' || !data) throw new Error('Not approved');
      leave(answerAddress(request, assistantsSite, { code: data }));
    } catch {
      busy.current = false;
      setState('failed');
    }
  };

  return (
    <Screen title={t('Let {name} read your Alprax?', { name })} sub={user?.email}>
      <ul>
        <li className="flex items-center gap-3.5 py-2"><Line lead={<RoundIcon icon={Eye} />} title={t('It can see')} detail={t('Your name and country, your balance, your payments and bills, and the names of your people')} /></li>
        <li className="flex items-center gap-3.5 py-2"><Line lead={<RoundIcon icon={Lock} />} title={t("It can't")} detail={t('Send money, change anything, or see your password, email or phone number')} /></li>
      </ul>
      {state === 'failed'
        ? <Note role="alert" className="mt-2">{t("That didn't work, and nothing was shared. Please try again.")}</Note>
        : <p className="mt-2 text-[15px] text-app-muted">{t('What it reads goes to {maker}, the company behind {name}. You can stop this at any time in your profile.', { maker: assistantMaker[request.who], name })}</p>}
      <Actions>
        <AppButton disabled={state === 'busy'} onClick={() => void allow()}>{state === 'busy' ? t('Connecting…') : t('Yes, let it read')}</AppButton>
        <AppButton tone="secondary" disabled={state === 'busy'} onClick={() => leave(answerAddress(request, assistantsSite, { error: 'access_denied' }))}>{t('No')}</AppButton>
      </Actions>
    </Screen>
  );
};

export default OAuthConsent;
