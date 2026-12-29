import { useLayoutEffect, useMemo, useRef } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AbstractAccountService } from '@/services/account/AbstractAccountService';
import { useAuth } from '@/contexts/AuthContext';
import { toast } from 'sonner';

export function useUserAccount() {
  const { user, loading } = useAuth();
  const ownerId = !loading ? user?.id : undefined;
  const scope = useMemo(() => ({ ownerId }), [ownerId]);
  const committed = useRef<typeof scope | null>(null);
  useLayoutEffect(() => {
    committed.current = scope;
    return () => { committed.current = null; };
  }, [scope]);
  const current = () => !!ownerId && committed.current === scope;
  const queryClient = useQueryClient();
  const queryKey = ['user-account', ownerId];
  const query = useQuery({
    queryKey,
    enabled: !!ownerId,
    queryFn: async () => {
      if (!current()) throw new Error('Account owner unavailable');
      const account = await AbstractAccountService.getAccount(ownerId);
      if (!current()) throw new Error('Account owner changed');
      return { ownerId, account };
    },
    // useNotices asks for new payments every minute. This catches what it missed, and tries again sooner after a failure.
    refetchInterval: ({ state }) => (state.status === 'error' ? 1 : 5) * 60_000,
    // "Not set up yet" is out of date as soon as the setup screen closes.
    refetchOnMount: ({ state }) => state.data?.account ? true : 'always',
  });
  const account = ownerId && query.data?.ownerId === ownerId ? query.data.account : undefined;
  const refreshAccount = async () => {
    if (current()) await queryClient.invalidateQueries({ queryKey, exact: true });
  };
  const updateCurrency = async (currency: 'USD' | 'EUR' | 'GBP') => {
    if (!current() || !account) return false;
    try {
      const success = await AbstractAccountService.updatePreferredCurrency(ownerId, currency, current);
      if (!current()) return false;
      if (success) {
        await refreshAccount();
        if (!current()) return false;
        toast.success(`Currency updated to ${currency}`);
      }
      return success;
    } catch {
      if (current()) toast.error('Failed to update currency');
      return false;
    }
  };
  return {
    account,
    balance: account?.balance ?? 0,
    currency: account?.currency ?? 'EUR',
    accountId: account?.accountId,
    isLoading: loading || (!!ownerId && (query.isLoading || (!account && query.isFetching))),
    error: ownerId ? query.error : null,
    refreshAccount,
    updateCurrency,
  };
}
