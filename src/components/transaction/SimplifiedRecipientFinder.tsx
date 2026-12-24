import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/contexts/AuthContext';
import { useFavoriteRecipients } from '@/hooks/useFavoriteRecipients';
import type { FavoriteRecipient } from '@/types/favoriteRecipient';

interface SimplifiedRecipientFinderProps {
  onSelectRecipient: (recipient: FavoriteRecipient) => void;
}

export function SimplifiedRecipientFinder({ onSelectRecipient }: SimplifiedRecipientFinderProps) {
  const { user, loading } = useAuth();
  const { recipients, isLoading, recipientsError, refetchRecipients } = useFavoriteRecipients();
  const ownerId = !loading ? user?.id ?? null : null;
  const scope = useMemo(() => ({ ownerId }), [ownerId]);
  const [filter, setFilter] = useState({ scope, value: '' });
  const committed = useRef<{ scope: typeof scope; recipients: FavoriteRecipient[]; onSelectRecipient: SimplifiedRecipientFinderProps['onSelectRecipient'] } | null>(null);
  const owned = ownerId && !isLoading && !recipientsError
    ? (recipients ?? []).filter(recipient => recipient.user_id === ownerId)
    : [];
  useLayoutEffect(() => {
    committed.current = { scope, recipients: owned, onSelectRecipient };
    return () => { committed.current = null; };
  });
  const select = (id: string) => {
    const current = committed.current;
    if (!ownerId || current?.scope !== scope) return;
    const recipient = current.recipients.find(candidate => candidate.id === id && candidate.user_id === ownerId);
    if (recipient) current.onSelectRecipient(recipient);
  };
  const retry = async () => {
    if (!ownerId || committed.current?.scope !== scope) return;
    try { await refetchRecipients(); } catch { /* The hook owns the visible error state. */ }
  };
  const search = filter.scope === scope ? filter.value : '';
  const visible = owned.filter(recipient => recipient.recipient_name.toLowerCase().includes(search.trim().toLowerCase()));
  return <div className="space-y-4">
    <p className="text-sm text-white/70">Choose a saved recipient. Directory search and adding new recipients here are currently unavailable.</p>
    {loading || isLoading ? <p role="status">Loading saved recipients...</p>
      : !ownerId ? <p role="status">Sign in to view saved recipients.</p>
      : recipientsError ? <div role="alert"><p>Saved recipients are unavailable.</p><Button type="button" onClick={() => { void retry(); }}>Retry</Button></div>
      : owned.length === 0 ? <p role="status">No saved recipients.</p>
      : <>
        <Input aria-label="Filter saved recipients" placeholder="Filter saved recipients by name" value={search} onChange={event => setFilter({ scope, value: event.target.value })} />
        {visible.length === 0 ? <p role="status">No saved recipients match your search.</p> : visible.map(recipient =>
          <Button type="button" variant="outline" key={recipient.id} onClick={() => select(recipient.id)} className="w-full justify-start">{recipient.recipient_name}</Button>)}
      </>}
  </div>;
}
