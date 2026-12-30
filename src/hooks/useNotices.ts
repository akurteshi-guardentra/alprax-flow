import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/contexts/AuthContext';
import { supabase } from '@/integrations/supabase/client';

const KINDS = ['arrived', 'delivered', 'sign_in', 'answer', 'bill_paid', 'bill_returned'] as const;
export type NoticeKind = typeof KINDS[number];
export type SwitchedKind = Extract<NoticeKind, 'arrived' | 'delivered'>;
export interface Notice { id: string; kind: NoticeKind; person: string | null; at: string; new: boolean }
/** `payments` changes whenever one of the person's payments finishes. Older servers don't send it. */
interface Notices { ownerId: string; unread: number; off: string[]; notices: Notice[]; payments?: string }
const keyOf = (ownerId: string | undefined) => ['notices', ownerId];

function toNotices(ownerId: string, data: unknown): Notices {
  const { unread, off, notices, payments } = (data ?? {}) as Partial<Notices>;
  if (typeof unread !== 'number' || !Array.isArray(off) || !Array.isArray(notices)) throw new Error('Notices unavailable');
  return { ownerId, unread, off, notices: notices.filter(notice => KINDS.includes(notice.kind)), payments };
}

/**
 * What happened on the signed-in person's account. Undefined while it isn't known.
 * The menu keeps watch: it asks once a minute and when the person comes back to the
 * app. The balance and the history are read again only when a payment has finished.
 */
export function useNotices({ watch = false } = {}) {
  const { user, loading } = useAuth();
  const ownerId = loading ? undefined : user?.id;
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: keyOf(ownerId),
    enabled: !!ownerId,
    retry: 1,
    staleTime: 15_000,
    refetchInterval: watch && 60_000,
    refetchOnWindowFocus: watch,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('my_notices');
      if (error) throw new Error('Notices unavailable');
      const before = queryClient.getQueryData<Notices>(keyOf(ownerId)), now = toNotices(ownerId!, data);
      if (before && before.payments !== now.payments) {
        for (const name of ['user-account', 'transaction-history']) void queryClient.invalidateQueries({ queryKey: [name, ownerId] });
      }
      return now;
    },
  });
  const known = ownerId && query.data?.ownerId === ownerId ? query.data : undefined;
  const change = (update: (now: Notices) => Notices) => queryClient.setQueryData<Notices>(keyOf(ownerId), now => now && update(now));

  return {
    known,
    failed: !!ownerId && query.isError && !known,
    refresh: () => queryClient.invalidateQueries({ queryKey: keyOf(ownerId), exact: true }),
    /** Counts everything up to this moment as seen. The list keeps its marks until it loads again. */
    markRead: async (until: string) => {
      const { error } = await supabase.rpc('read_my_notices', { p_until: until });
      if (!error) change(now => ({ ...now, unread: 0 }));
    },
    /** Throws when it couldn't be saved. */
    switchKind: async (kind: SwitchedKind, on: boolean) => {
      const { error } = await supabase.rpc('switch_notice', { p_kind: kind, p_on: on });
      if (error) throw new Error('Notice switch unavailable');
      change(now => ({ ...now, off: on ? now.off.filter(other => other !== kind) : [...now.off, kind] }));
    },
  };
}
