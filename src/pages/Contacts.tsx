import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { Actions, AppButton, Avatar, Line, Screen, TextLink } from '@/components/app/ui';
import { Button } from '@/components/ui/button';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '@/contexts/AuthContext';
import { useFavoriteRecipients } from '@/hooks/useFavoriteRecipients';
import type { FavoriteRecipient } from '@/types/favoriteRecipient';
import { useWebMCP } from 'use-webmcp-tool';
import { COPY } from '@/lib/constants/copy';
import { countryText } from '@/lib/people-text';
import { t } from '@/lib/language';

const Contacts = () => {
  const navigate = useNavigate();
  const { user, loading } = useAuth();
  const { recipients, isLoading: recipientsLoading, recipientsError, refetchRecipients, removeRecipient, isRemoving } = useFavoriteRecipients();
  const [removing, setRemoving] = useState(false);
  const ownerId = !loading ? user?.id ?? null : null;
  const scope = useMemo(() => ({ ownerId }), [ownerId]);
  const isLoading = loading || (!!ownerId && recipientsLoading);
  const contactsAvailable = !!ownerId && !isLoading && !recipientsError && recipients !== undefined;
  const contacts = contactsAvailable ? recipients.filter(contact => contact.user_id === ownerId) : [];
  const committed = useRef<{ scope: typeof scope; contacts: FavoriteRecipient[]; available: boolean; loading: boolean } | null>(null);
  useLayoutEffect(() => {
    committed.current = { scope, contacts, available: contactsAvailable, loading: isLoading };
    return () => { committed.current = null; };
  });
  useWebMCP({
    name: 'read_visible_contacts',
    description: 'Read the saved recipients currently shown on the Contacts page; does not send money or change the page.',
    annotations: { readOnlyHint: true, untrustedContentHint: true },
    execute: () => {
      const current = committed.current;
      if (current?.scope !== scope) throw new Error(COPY.AGENT.CONTACTS_UNAVAILABLE);
      if (current.loading) return COPY.AGENT.CONTACTS_LOADING;
      if (!current.available) throw new Error(COPY.AGENT.CONTACTS_UNAVAILABLE);
      return current.contacts.length === 0 ? COPY.AGENT.CONTACTS_EMPTY : current.contacts.map(contact =>
        contact.id + ': ' + contact.recipient_name + ' — ' + (contact.relationship || 'Contact') + ', ' + contact.country + ', ' + contact.currency
      ).join('\n');
    },
  });
  const handleSendMoney = (id: string) => {
    const current = committed.current;
    if (current?.scope !== scope || !current.available) return;
    const contact = current.contacts.find(candidate => candidate.id === id && candidate.user_id === ownerId);
    if (contact) navigate('/send-money', { state: { selectedContact: contact } });
  };
  const retry = async () => {
    if (!ownerId || committed.current?.scope !== scope) return;
    try { await refetchRecipients(); } catch { /* The hook owns the visible error state. */ }
  };

  return (
    <Screen nav title={t('Your people')} onBack={() => navigate(-1)}>
      {isLoading ? <p role="status">{t('Loading your people…')}</p>
        : !contactsAvailable ? <div role="alert"><p>{t("We can't show your people right now.")}</p>{ownerId && <Button className="ax-btn soft mt-3 !rounded-full !text-app-ink" onClick={() => { void retry(); }}>{t('Try again')}</Button>}</div>
        : contacts.length === 0 ? <>
          <h2>{t('Nobody saved yet')}</h2>
          <p className="mt-1 text-app-muted">{t('Send money to someone, then save them from the receipt. Next time you only pick their name.')}</p>
          <Actions><AppButton onClick={() => navigate('/send-money')}>{t('Send money')}</AppButton></Actions>
        </>
        : <><ul>
          {contacts.map(contact => (
            <li key={contact.id} className="flex items-center gap-3.5 py-2">
              <Line lead={<Avatar name={contact.recipient_name} />} title={contact.recipient_name} detail={countryText(contact.country)} />
              {removing
                ? <AppButton tone="secondary" aria-label={t('Remove {name}', { name: contact.recipient_name })} disabled={isRemoving} className="!w-auto !min-h-11 !px-4 !text-[15px]" onClick={() => removeRecipient(contact.id)}>{t('Remove')}</AppButton>
                : <Button aria-label={t('Send to {name}', { name: contact.recipient_name })} className="ax-btn soft !w-auto !min-h-11 !rounded-full !px-4 !text-[15px] !text-app-ink" onClick={() => handleSendMoney(contact.id)}>{t('Send')}<ChevronRight aria-hidden className="h-4 w-4" /></Button>}
            </li>
          ))}
        </ul>
        <TextLink className="mt-3" onClick={() => setRemoving(value => !value)}>{removing ? t('Done') : t('Remove someone')}</TextLink>
        </>}
    </Screen>
  );
};

export default Contacts;
