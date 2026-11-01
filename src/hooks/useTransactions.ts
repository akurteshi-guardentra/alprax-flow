import { useLayoutEffect, useRef } from 'react';
import { useQuery, useMutation, useQueryClient, type MutateOptions } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { toast } from 'sonner';

export interface Transaction {
  id: string;
  user_id: string;
  type: 'income' | 'expense' | 'transfer';
  amount: number;
  currency: string;
  category: string;
  description: string;
  date: string;
  status: 'completed' | 'pending' | 'failed';
}

type NewTransaction = Omit<Transaction, 'id' | 'user_id'>;
type OwnedMutation<T> = { expectedOwnerId: string | null; value: T };

export function useTransactions() {
  const queryClient = useQueryClient();
  const { user, loading: authLoading } = useAuth();
  const ownerId = user?.id ?? null;
  const activeOwnerId = authLoading ? null : ownerId;
  const currentOwner = useRef<string | null>(null);
  useLayoutEffect(() => {
    currentOwner.current = activeOwnerId;
    return () => { currentOwner.current = null; };
  }, [activeOwnerId]);

  const verifyOwner = async (expectedOwnerId: string | null): Promise<string> => {
    if (!expectedOwnerId || currentOwner.current !== expectedOwnerId) throw new Error('Account changed');
    const { data, error } = await supabase.auth.getUser();
    if (error || data.user?.id !== expectedOwnerId || currentOwner.current !== expectedOwnerId) {
      throw new Error('Account verification failed');
    }
    return expectedOwnerId;
  };

  const { data: ownedTransactions, isLoading: queryLoading, isFetching } = useQuery({
    queryKey: ['transactions', ownerId],
    enabled: activeOwnerId !== null,
    queryFn: async () => {
      const verifiedOwnerId = await verifyOwner(activeOwnerId);
      const { data, error } = await supabase
        .from('transactions')
        .select('*')
        .eq('user_id', verifiedOwnerId)
        .order('date', { ascending: false });

      if (error || (data ?? []).some(row => row.user_id !== verifiedOwnerId)) {
        if (currentOwner.current === verifiedOwnerId) toast.error('Failed to fetch transactions');
        throw new Error('Unable to read transactions for this account');
      }
      // Tag the result as well as the key: inherited placeholderData must not expose
      // another account's rows while a new account request is pending.
      return { ownerId: verifiedOwnerId, transactions: (data ?? []) as Transaction[] };
    },
  });

  const addMutation = useMutation({
    mutationFn: async ({ expectedOwnerId, value }: OwnedMutation<NewTransaction>) => {
      const verifiedOwnerId = await verifyOwner(expectedOwnerId);
      const { data, error } = await supabase
        .from('transactions')
        .insert([{ ...value, user_id: verifiedOwnerId }])
        .select()
        .single();
      if (error || !data || data.user_id !== verifiedOwnerId) throw new Error('Unable to add transaction');
      return data as Transaction;
    },
    onSuccess: (_data, variables) => {
      void queryClient.invalidateQueries({ queryKey: ['transactions', variables.expectedOwnerId] });
      if (currentOwner.current !== variables.expectedOwnerId) return;
      void queryClient.invalidateQueries({ queryKey: ['stellar-balance'] });
      toast.success('Transaction added successfully');
    },
    onError: (_error, variables) => {
      if (currentOwner.current === variables.expectedOwnerId) toast.error('Failed to add transaction');
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async ({ expectedOwnerId, value: id }: OwnedMutation<string>) => {
      const verifiedOwnerId = await verifyOwner(expectedOwnerId);
      const { error } = await supabase
        .from('transactions')
        .delete()
        .eq('id', id)
        .eq('user_id', verifiedOwnerId);
      if (error) throw new Error('Unable to delete transaction');
      return id;
    },
    onSuccess: (_id, variables) => {
      void queryClient.invalidateQueries({ queryKey: ['transactions', variables.expectedOwnerId] });
      if (currentOwner.current !== variables.expectedOwnerId) return;
      void queryClient.invalidateQueries({ queryKey: ['stellar-balance'] });
    },
    onError: (_error, variables) => {
      if (currentOwner.current === variables.expectedOwnerId) toast.error('Failed to delete transaction');
    },
  });

  // Preserve the public mutate(value, options) API while storing the originating
  // account in variables. An old UI callback cannot adopt a newly logged-in owner.
  function scopedOptions<TData, TValue>(expectedOwnerId: string | null, options?: MutateOptions<TData, Error, TValue>): MutateOptions<TData, Error, OwnedMutation<TValue>> {
    return {
      onSuccess: (data, variables, context) => {
        if (currentOwner.current === expectedOwnerId) options?.onSuccess?.(data, variables.value, context);
      },
      onError: (error, variables, context) => {
        if (currentOwner.current === expectedOwnerId) options?.onError?.(error, variables.value, context);
      },
      onSettled: (data, error, variables, context) => {
        if (currentOwner.current === expectedOwnerId) options?.onSettled?.(data, error, variables.value, context);
      },
    };
  }

  return {
    transactions: activeOwnerId && ownedTransactions?.ownerId === activeOwnerId ? ownedTransactions.transactions : undefined,
    isLoading: authLoading || (activeOwnerId !== null && (queryLoading || (ownedTransactions?.ownerId !== activeOwnerId && isFetching))),
    addTransaction: (value: NewTransaction, options?: MutateOptions<Transaction, Error, NewTransaction>) => {
      addMutation.mutate({ expectedOwnerId: activeOwnerId, value }, scopedOptions(activeOwnerId, options));
    },
    isAdding: activeOwnerId !== null && addMutation.isPending && addMutation.variables?.expectedOwnerId === activeOwnerId,
    deleteTransaction: (value: string, options?: MutateOptions<string, Error, string>) => {
      deleteMutation.mutate({ expectedOwnerId: activeOwnerId, value }, scopedOptions(activeOwnerId, options));
    },
    isDeleting: activeOwnerId !== null && deleteMutation.isPending && deleteMutation.variables?.expectedOwnerId === activeOwnerId,
  };
}
