import { useQuery } from '@tanstack/react-query';
import { useAuth } from '@/contexts/AuthContext';
import { supabase } from '@/integrations/supabase/client';

/**
 * Why the signed-in person can't send money: 'identity', 'paused' or another word
 * from the server. Null means they can, or that it isn't known. The server decides
 * again on every payment, so this only saves a person from trying in vain.
 */
export function useSendingBlock(): string | null {
  const { user, loading } = useAuth();
  const ownerId = loading ? undefined : user?.id;
  const { data } = useQuery({
    queryKey: ['sending-block', ownerId],
    enabled: !!ownerId,
    retry: 1,
    staleTime: 0,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('my_sending_block');
      if (error || (data !== null && typeof data !== 'string')) throw new Error('Sending state unavailable');
      return { ownerId, reason: data };
    },
  });
  return ownerId && data?.ownerId === ownerId ? data.reason : null;
}
