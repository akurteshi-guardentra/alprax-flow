import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/contexts/AuthContext';
import { supabase } from '@/integrations/supabase/client';
import { readBills, type Bills } from '@/lib/read-bills';

const unfinished = (bills: Bills | undefined) => (bills?.payments ?? []).filter(({ state }) => state === 'paying' || state === 'paid' || state === 'refused').slice(0, 3);

/** The person's bills. Undefined while they aren't known. Finishes what is still open while a screen shows them. */
export function useBills() {
  const { user, loading } = useAuth();
  const ownerId = loading ? undefined : user?.id;
  const queryClient = useQueryClient();
  const queryKey = ['bills', ownerId];
  const query = useQuery({
    queryKey,
    enabled: !!ownerId,
    retry: 1,
    staleTime: 0, // What is shown depends on the country in the profile, which may just have changed.
    queryFn: async ({ signal }) => ({ ownerId, bills: await readBills(signal) }),
  });
  const bills = ownerId && query.data?.ownerId === ownerId ? query.data.bills : undefined;
  const refresh = () => queryClient.invalidateQueries({ queryKey, exact: true });

  const open = unfinished(bills);
  useQuery({
    queryKey: ['bill-progress', ownerId, open.map(({ id, state }) => `${id}:${state}`).join()],
    enabled: !!ownerId && open.length > 0,
    retry: false, staleTime: 0, gcTime: 0,
    refetchInterval: 20_000,
    queryFn: async ({ signal }) => {
      const { browserEuros } = await import('@/services/stellar/euro-client');
      const now: string[] = [];
      for (const { id } of open) now.push(await browserEuros().advanceBill(ownerId!, id, signal).catch(() => ''));
      if (now.some((state, index) => state && state !== open[index].state)) {
        for (const name of ['bills', 'user-account', 'transaction-history', 'notices']) void queryClient.invalidateQueries({ queryKey: [name, ownerId] });
      }
      return now;
    },
  });

  /** Each throws when it couldn't be saved. */
  const change = async (request: PromiseLike<{ error: unknown }>) => {
    if ((await request).error) throw new Error('Bills not saved');
    await refresh();
  };
  return {
    ownerId, bills, refresh,
    failed: !!ownerId && query.isError && !bills,
    setCountry: (country: string, on: boolean) => change(supabase.rpc('set_bill_country', { p_country: country, p_on: on })),
    save: (bill: string, name: string) => change(supabase.rpc('save_bill', { p_bill: bill, p_name: name })),
    forget: (saved: string) => change(supabase.rpc('forget_bill', { p_saved: saved })),
  };
}
