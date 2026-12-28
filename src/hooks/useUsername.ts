import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/contexts/AuthContext';
import { supabase } from '@/integrations/supabase/client';

export type UsernameAnswer = 'free' | 'saved' | 'taken' | 'reserved' | 'invalid' | 'have_one' | 'too_many';
const ANSWERS: readonly string[] = ['free', 'saved', 'taken', 'reserved', 'invalid', 'have_one', 'too_many'] satisfies UsernameAnswer[];
const keyOf = (ownerId: string | undefined) => ['username', ownerId];

/** The signed-in person's own username: null when they have none, undefined while it isn't known. */
export function useUsername() {
  const { user, loading } = useAuth();
  const ownerId = loading ? undefined : user?.id;
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: keyOf(ownerId),
    enabled: !!ownerId,
    retry: 1,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('my_username');
      if (error || (data !== null && typeof data !== 'string')) throw new Error('Username unavailable');
      return { ownerId, username: data };
    },
  });
  const username = ownerId && query.data?.ownerId === ownerId ? query.data.username : undefined;
  const refresh = () => queryClient.invalidateQueries({ queryKey: keyOf(ownerId), exact: true });
  return { username, failed: !!ownerId && query.isError && username === undefined, refresh };
}

/** Asks whether a name is free, and with `save` keeps it for good. Any failure throws. */
export async function askUsername(name: string, save: boolean): Promise<UsernameAnswer> {
  const { data, error } = await supabase.rpc('choose_username', { p_name: name, p_save: save });
  if (error || !ANSWERS.includes(data)) throw new Error('Username unavailable');
  return data as UsernameAnswer;
}
