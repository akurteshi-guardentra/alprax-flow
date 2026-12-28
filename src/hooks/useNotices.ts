import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/contexts/AuthContext';
import { supabase } from '@/integrations/supabase/client';

const KINDS = ['arrived', 'delivered', 'sign_in', 'answer'] as const;
export type NoticeKind = typeof KINDS[number];
export type SwitchedKind = Extract<NoticeKind, 'arrived' | 'delivered'>;
export interface Notice { id: string; kind: NoticeKind; person: string | null; at: string; new: boolean }
interface Notices { ownerId: string; unread: number; off: string[]; notices: Notice[] }
const keyOf = (ownerId: string | undefined) => ['notices', ownerId];

function toNotices(ownerId: string, data: unknown): Notices {
  const { unread, off, notices } = (data ?? {}) as Partial<Notices>;
  if (typeof unread !== 'number' || !Array.isArray(off) || !Array.isArray(notices)) throw new Error('Notices unavailable');
  return { ownerId, unread, off, notices: notices.filter(notice => KINDS.includes(notice.kind)) };
}

/** What happened on the signed-in person's account. Undefined while it isn't known. */
export function useNotices() {
  const { user, loading } = useAuth();
  const ownerId = loading ? undefined : user?.id;
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: keyOf(ownerId),
    enabled: !!ownerId,
    retry: 1,
    refetchInterval: 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('my_notices');
      if (error) throw new Error('Notices unavailable');
      return toNotices(ownerId!, data);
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
