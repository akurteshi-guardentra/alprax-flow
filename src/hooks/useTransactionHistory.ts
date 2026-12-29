import { useLayoutEffect, useMemo, useRef } from 'react';
import { useQuery, useQueryClient, type QueryObserverResult } from '@tanstack/react-query';
import { getEnhancedTransactionHistory } from '@/services/stellar/history';
import { useAuth } from '@/contexts/AuthContext';
import { useStellarAccount } from './useStellarAccount';

type HistoryRows = Awaited<ReturnType<typeof getEnhancedTransactionHistory>>;

export function useTransactionHistory() {
  const queryClient = useQueryClient();
  const { user, loading } = useAuth();
  const { publicKey, isLoading: accountLoading, accountsUnavailable = false } = useStellarAccount();
  const ownerId = !loading ? user?.id ?? null : null;
  const scope = useMemo(() => ({ ownerId, publicKey }), [ownerId, publicKey]);
  const committed = useRef<typeof scope | null>(null);
  useLayoutEffect(() => {
    committed.current = scope;
    return () => { committed.current = null; };
  }, [scope]);
  const current = () => !!ownerId && !!publicKey && committed.current === scope;
  const assertCurrent = () => { if (!current()) throw new Error('Account changed'); };
  const queryKey = ['transaction-history', ownerId, publicKey];
  const query = useQuery({
    queryKey,
    enabled: !!ownerId && !!publicKey,
    queryFn: async () => {
      assertCurrent();
      // Payments from before the test euros have no amount that means anything now.
      const transactions = (await getEnhancedTransactionHistory(publicKey, ownerId)).filter(row => row.from_asset !== 'XLM');
      assertCurrent();
      return { ownerId, publicKey, transactions };
    },
    // useNotices asks for new payments every minute. This catches what it missed, and tries again sooner after a failure.
    refetchInterval: ({ state }) => (state.status === 'error' ? 1 : 5) * 60_000,
    staleTime: 60_000,
    retry: 2,
    retryDelay: 1000,
  });
  const owned = !!ownerId && !!publicKey && !query.isError
    && query.data?.ownerId === ownerId && query.data.publicKey === publicKey;
  const refetch = (): Promise<QueryObserverResult<HistoryRows, Error>> => {
    const operation = (async (): Promise<QueryObserverResult<HistoryRows, Error>> => {
      assertCurrent();
      await queryClient.invalidateQueries({ queryKey, exact: true, refetchType: 'none' });
      assertCurrent();
      await queryClient.invalidateQueries({ queryKey: ['stellar', 'account', ownerId, publicKey, 'balance'], exact: true });
      assertCurrent();
      const result = await query.refetch({ throwOnError: true });
      assertCurrent();
      if (!result.isSuccess || !result.data || result.data.ownerId !== ownerId || result.data.publicKey !== publicKey) {
        throw new Error('Unable to refresh transaction history');
      }
      return { ...result, data: result.data.transactions, promise: Promise.resolve(result.data.transactions), refetch };
    })();
    // Button callers may ignore the promise; awaiters still receive a rejection on failure.
    void operation.catch(() => {});
    return operation;
  };
  return {
    transactions: owned ? query.data.transactions : [],
    isLoading: loading || (!!ownerId && !publicKey && !!accountLoading) || (!!ownerId && !!publicKey && (query.isLoading || (!owned && query.isFetching))),
    // A failed account lookup must not look like an empty history.
    error: !!ownerId && (accountsUnavailable || (!!publicKey && query.isError)),
    refetch,
    retry: () => {
      if (accountsUnavailable) void queryClient.invalidateQueries({ queryKey: ['stellar', 'accounts', ownerId], exact: true });
      else void refetch();
    },
  };
}
