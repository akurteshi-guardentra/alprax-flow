import { useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { Actions, AppButton, Note, Screen, TextArea, TextLink } from '@/components/app/ui';
import { useAuth } from '@/contexts/AuthContext';
import { supabase } from '@/integrations/supabase/client';
import { dateText, t } from '@/lib/language';

const LONGEST = 2000;

/** A message to the Alprax team, and what they answered to earlier ones. */
const WriteToUs = () => {
  const navigate = useNavigate();
  const { user } = useAuth();
  const [text, setText] = useState('');
  const [reading, setReading] = useState(false);
  const [sending, setSending] = useState(false);
  const messages = useQuery({
    queryKey: ['help-messages', user?.id],
    enabled: !!user?.id,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('my_help_messages');
      if (error || !Array.isArray(data)) throw new Error('Messages unavailable');
      return data;
    },
  });

  const send = async (event: FormEvent) => {
    event.preventDefault();
    if (!text.trim() || sending) return;
    setSending(true);
    try {
      const { data, error } = await supabase.rpc('send_help_message', { p_text: text });
      if (data === 'too_many') toast.error(t("You've sent many messages today. Please write again tomorrow."));
      else if (error || data !== 'sent') throw new Error('Message not sent');
      else {
        setText('');
        toast.success(t('Your message is with us'));
        void messages.refetch();
      }
    } catch {
      toast.error(t("Your message wasn't sent. Please try again."));
    } finally {
      setSending(false);
    }
  };

  if (reading && messages.data) {
    return (
      <Screen nav key="read" title={t('Your messages')} onBack={() => setReading(false)}>
        <ul className="grid gap-5">
          {messages.data.map(message => (
            <li key={message.id}>
              <p className="text-sm text-app-muted">{dateText(new Date(message.sent_at), 'time')}</p>
              <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{message.body}</p>
              {message.answer ? <Note title={t('Our answer')} className="mt-2 whitespace-pre-wrap [overflow-wrap:anywhere]">{message.answer}</Note>
                : <p className="mt-1 text-sm font-semibold">{t('Not answered yet')}</p>}
            </li>
          ))}
        </ul>
      </Screen>
    );
  }
  return (
    <Screen key="write" title={t('Write to us')} sub={t('You find our answer here.')} onBack={() => navigate('/help')}>
      <form onSubmit={event => void send(event)}>
        <TextArea label={t('Your message')} hint={t('Never send us your password or a sign-in code.')} rows={3} maxLength={LONGEST} disabled={sending} value={text} onChange={event => setText(event.target.value)} />
        <Actions>
          <AppButton type="submit" disabled={!text.trim() || sending}>{sending ? t('Sending…') : t('Send message')}</AppButton>
          {messages.isError ? <p role="alert" className="text-center">{t("We can't show your messages right now.")} <TextLink onClick={() => void messages.refetch()}>{t('Try again')}</TextLink></p>
            : !!messages.data?.length && <AppButton tone="secondary" onClick={() => setReading(true)}>{t('Your messages')} ({messages.data.length})</AppButton>}
        </Actions>
      </form>
    </Screen>
  );
};

export default WriteToUs;
