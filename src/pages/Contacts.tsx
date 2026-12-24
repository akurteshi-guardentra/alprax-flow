import { useLayoutEffect, useMemo, useRef } from 'react';
import { motion } from 'framer-motion';
import { ArrowLeft, Send, User } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ModernCard, ModernCardContent, ModernCardHeader, ModernCardTitle } from '@/components/ui/modern-card';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '@/contexts/AuthContext';
import { useFavoriteRecipients } from '@/hooks/useFavoriteRecipients';
import type { FavoriteRecipient } from '@/types/favoriteRecipient';
import { useWebMCP } from 'use-webmcp-tool';
import { runWebMCPTool } from '@/lib/webmcp-telemetry';
import { COPY } from '@/lib/constants/copy';

const Contacts = () => {
  const navigate = useNavigate();
  const { user, loading } = useAuth();
  const { recipients, isLoading: recipientsLoading, recipientsError, refetchRecipients } = useFavoriteRecipients();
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
    execute: () => runWebMCPTool('read_visible_contacts', () => {
      const current = committed.current;
      if (current?.scope !== scope) throw new Error(COPY.AGENT.CONTACTS_UNAVAILABLE);
      if (current.loading) return COPY.AGENT.CONTACTS_LOADING;
      if (!current.available) throw new Error(COPY.AGENT.CONTACTS_UNAVAILABLE);
      return current.contacts.length === 0 ? COPY.AGENT.CONTACTS_EMPTY : current.contacts.map(contact =>
        contact.id + ': ' + contact.recipient_name + ' — ' + (contact.relationship || 'Contact') + ', ' + contact.country + ', ' + contact.currency
      ).join('\n');
    }),
  });
  const handleSendMoney = (id: string) => {
    const current = committed.current;
    if (current?.scope !== scope || !current.available) return;
    const contact = current.contacts.find(candidate => candidate.id === id && candidate.user_id === ownerId);
    if (contact) navigate('/payments', { state: { selectedContact: contact } });
  };
  const retry = async () => {
    if (!ownerId || committed.current?.scope !== scope) return;
    try { await refetchRecipients(); } catch { /* The hook owns the visible error state. */ }
  };

  const getInitials = (name: string) => {
    return name.split(' ').map(n => n[0]).join('').toUpperCase().slice(0, 2);
  };

  const getAvatarColor = (name: string) => {
    const colors = [
      'bg-blue-500', 'bg-green-500', 'bg-purple-500', 'bg-pink-500',
      'bg-yellow-500', 'bg-red-500', 'bg-indigo-500', 'bg-teal-500'
    ];
    let hash = 0;
    for (let i = 0; i < name.length; i++) {
      hash = name.charCodeAt(i) + ((hash << 5) - hash);
    }
    return colors[Math.abs(hash) % colors.length];
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-900 via-blue-900/20 to-purple-900/20 p-4">
      <div className="max-w-2xl mx-auto space-y-6">
        {/* Header */}
        <motion.div
          initial={{ opacity: 0, y: -20 }}
          animate={{ opacity: 1, y: 0 }}
          className="flex items-center justify-between"
        >
          <div className="flex items-center gap-4">
            <Button
              variant="ghost"
              size="icon"
              aria-label="Back"
              onClick={() => navigate(-1)}
              className="text-white hover:bg-white/10"
            >
              <ArrowLeft className="w-5 h-5" />
            </Button>
            <div>
              <h1 className="text-2xl font-bold text-white">Contacts</h1>
              <p className="text-white/70">View your saved recipients</p>
            </div>
          </div>
          <p className="text-sm text-white/70">Adding, editing and deleting contacts here are currently unavailable.</p>
        </motion.div>

        {/* Contacts List */}
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.1 }}
        >
          <ModernCard variant="glass">
            <ModernCardHeader>
              <ModernCardTitle className="flex items-center gap-2">
                <User className="w-5 h-5" />
                My Contacts ({contacts.length})
              </ModernCardTitle>
            </ModernCardHeader>
            <ModernCardContent>
              {isLoading ? (
                <div className="text-center py-8 text-white/60">
                  Loading contacts...
                </div>
              ) : !contactsAvailable ? (
                <div role="alert"><p>Contacts are unavailable.</p>{ownerId && <Button onClick={() => { void retry(); }}>Retry</Button>}</div>
              ) : contacts.length === 0 ? (
                <div className="text-center py-8">
                  <User className="w-12 h-12 text-white/40 mx-auto mb-4" />
                  <h3 className="text-lg font-medium text-white mb-2">No contacts yet</h3>
                  <p className="text-white/60">Your saved recipients will appear here.</p>
                </div>
              ) : (
                <div className="space-y-3">
                  {contacts.map((contact) => (
                    <motion.div
                      key={contact.id}
                      initial={{ opacity: 0, x: -20 }}
                      animate={{ opacity: 1, x: 0 }}
                      className="p-4 rounded-lg bg-white/5 border border-white/10 hover:bg-white/10 transition-colors"
                    >
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-3">
                          <div className={`w-12 h-12 rounded-full ${getAvatarColor(contact.recipient_name)} flex items-center justify-center`}>
                            <span className="text-white font-medium">
                              {getInitials(contact.recipient_name)}
                            </span>
                          </div>
                          <div>
                            <h3 className="font-medium text-white">{contact.recipient_name}</h3>
                            <p className="text-sm text-white/60">
                              {contact.relationship || 'Contact'} • {contact.country} • {contact.currency}
                            </p>
                            {contact.last_sent_at && (
                              <p className="text-xs text-white/40">
                                Last payment: {new Date(contact.last_sent_at).toLocaleDateString()}
                              </p>
                            )}
                          </div>
                        </div>
                        
                        <div className="flex items-center gap-2">
                          <Button
                            size="sm"
                            onClick={() => handleSendMoney(contact.id)}
                            className="bg-blue-600 hover:bg-blue-700 text-white"
                          >
                            <Send className="w-4 h-4 mr-1" />
                            Send
                          </Button>

                        </div>
                      </div>
                    </motion.div>
                  ))}
                </div>
              )}
            </ModernCardContent>
          </ModernCard>
        </motion.div>
      </div>
    </div>
  );
};

export default Contacts;
