
import { useQuery } from '@tanstack/react-query';
import { PaymentService } from '@/services/PaymentService';
import { useAuth } from '@/contexts/AuthContext';

export function useFundingTransactions() {
  const { user, loading } = useAuth();
  const ownerId = loading ? undefined : user?.id;
  const {
    data: transactions,
    isLoading,
    error,
    refetch
  } = useQuery({
    queryKey: ['funding-transactions', ownerId],
    queryFn: () => ownerId ? PaymentService.getFundingTransactions(ownerId) : Promise.resolve([]),
    enabled: !!ownerId,
    placeholderData: () => undefined,
    refetchInterval: 10000, // Refresh every 10 seconds
    staleTime: 5000
  });

  return {
    transactions: ownerId ? transactions || [] : [],
    isLoading: loading || (!!ownerId && isLoading),
    error: !!error,
    refetch
  };
}
