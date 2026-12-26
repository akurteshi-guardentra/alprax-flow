import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '@/contexts/AuthContext';
import { supabase } from '@/integrations/supabase/client';

export type IdentityCheckState = 'none' | 'started' | 'checking' | 'approved' | 'declined' | 'closed';
const STATES: readonly unknown[] = ['started', 'checking', 'approved', 'declined', 'closed'] satisfies IdentityCheckState[];

export type IdentityCheckPart = 'id' | 'face' | 'phone' | 'address';
const PARTS: readonly unknown[] = ['id', 'face', 'phone', 'address'] satisfies IdentityCheckPart[];

function readCheck(data: unknown): { state: IdentityCheckState; problems: IdentityCheckPart[] } {
  if (data === null) return { state: 'none', problems: [] };
  const { state, problems } = data as Record<string, unknown>;
  if (!STATES.includes(state) || !Array.isArray(problems)) throw new Error('ID check unavailable');
  return { state: state as IdentityCheckState, problems: problems.filter(part => PARTS.includes(part)) };
}

/** ID checks exist only on the dev site, in the provider's test mode. */
export const testIdCheckOpen = () => import.meta.env.VITE_ENABLE_TEST_ID_CHECK === 'true';

/**
 * The state of the signed-in person's latest ID check, undefined while it isn't known.
 * With `waiting`, it asks again for a minute, because a result can arrive after the person is back.
 */
export function useIdentityCheck(open: boolean, waiting: boolean) {
  const { user, loading } = useAuth();
  const ownerId = loading ? undefined : user?.id;
  const [patient, setPatient] = useState(waiting);
  useEffect(() => {
    if (!patient) return;
    const timer = setTimeout(() => setPatient(false), 60_000);
    return () => clearTimeout(timer);
  }, [patient]);
  const query = useQuery({
    queryKey: ['identity-check', ownerId],
    enabled: open && !!ownerId,
    retry: 1,
    staleTime: 0,
    refetchInterval: ({ state }) => patient && (!state.data || state.data.state === 'started') ? 3000 : false,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('my_identity_check_details');
      if (error) throw new Error('ID check unavailable');
      return { ownerId, ...readCheck(data) };
    },
  });
  const mine = ownerId && query.data?.ownerId === ownerId ? query.data : undefined;
  const state = mine?.state;
  return { state, problems: mine?.problems ?? [], waiting: patient && state === 'started', failed: query.isError && state === undefined };
}

/** Asks for the provider's page. Null means that ID checks aren't set up. Any failure throws. */
export async function startIdentityCheck(): Promise<string | null> {
  const { data, error } = await supabase.functions.invoke('identity-check/start', { body: {} });
  if (error) throw new Error('ID check unavailable');
  if (data?.closed === true) return null;
  const url = new URL(data?.url);
  if (url.protocol !== 'https:' || !url.hostname.endsWith('.didit.me')) throw new Error('Unexpected ID check address');
  return url.href;
}
