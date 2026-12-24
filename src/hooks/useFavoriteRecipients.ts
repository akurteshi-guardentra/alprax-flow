import { useLayoutEffect, useMemo, useRef } from 'react';
import { useQuery, useMutation, useQueryClient, type MutateOptions, type RefetchOptions } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { toast } from 'sonner';
import type { FavoriteRecipient } from '@/types/favoriteRecipient';

export interface CreateRecipientInput {
  recipient_name: string;
  stellar_address: string;
  country: string;
  currency: string;
  relationship?: string;
}
type Scope = { ownerId: string | null };
type OwnedInput = { scope: Scope; value: CreateRecipientInput };

export function useFavoriteRecipients() {
  const queryClient = useQueryClient();
  const { user, loading } = useAuth();
  const ownerId = !loading ? user?.id ?? null : null;
  const scope = useMemo<Scope>(() => ({ ownerId }), [ownerId]);
  const committed = useRef<Scope | null>(null);
  useLayoutEffect(() => {
    committed.current = scope;
    return () => { committed.current = null; };
  }, [scope]);
  const current = (origin: Scope) => !!origin.ownerId && committed.current === origin;
  const verify = async (origin: Scope) => {
    if (!current(origin)) throw new Error('Account changed');
    const { data, error } = await supabase.auth.getUser();
    if (!current(origin) || error || data.user?.id !== origin.ownerId) throw new Error('Account verification failed');
    return origin.ownerId;
  };
  const query = useQuery({
    queryKey: ['favorite-recipients', ownerId],
    enabled: !!ownerId,
    queryFn: async () => {
      const owner = await verify(scope);
      const { data, error } = await supabase.from('favorite_recipients').select('*')
        .eq('user_id', owner).order('recipient_name').returns<FavoriteRecipient[]>();
      if (!current(scope) || error || (data ?? []).some(row => row.user_id !== owner)) {
        throw new Error('Unable to load saved recipients');
      }
      return { ownerId: owner, recipients: data ?? [] };
    },
  });
  const add = useMutation({
    mutationFn: async ({ scope: origin, value }: OwnedInput) => {
      const owner = await verify(origin);
      const { recipient_name, stellar_address, country, currency, relationship } = value;
      const { data, error } = await supabase.from('favorite_recipients')
        .insert([{ recipient_name, stellar_address, country, currency, relationship, user_id: owner }]).select().single();
      if (error || !data || data.user_id !== owner) throw new Error('Unable to add saved recipient');
      return data;
    },
    onSuccess: (_data, { scope: origin }) => {
      void queryClient.invalidateQueries({ queryKey: ['favorite-recipients', origin.ownerId], exact: true });
      if (current(origin)) toast.success('Recipient added successfully');
    },
    onError: (_error, { scope: origin }) => { if (current(origin)) toast.error('Failed to add recipient'); },
  });
  const recipients = ownerId && query.data?.ownerId === ownerId ? query.data.recipients : undefined;
  type Added = Awaited<ReturnType<typeof add.mutateAsync>>;
  return {
    recipients,
    isLoading: loading || (!!ownerId && (query.isLoading || (!recipients && query.isFetching))),
    recipientsError: ownerId ? query.error : null,
    refetchRecipients: async (options?: RefetchOptions) => {
      if (!current(scope)) return undefined;
      const result = await query.refetch(options);
      if (!current(scope)) return undefined;
      return { ...result, data: result.data?.ownerId === scope.ownerId ? result.data.recipients : undefined };
    },
    addRecipient: (value: CreateRecipientInput, callbacks?: MutateOptions<Added, Error, CreateRecipientInput>) => {
      add.mutate({ scope, value }, {
        onSuccess: (data, variables, context) => { if (current(scope)) callbacks?.onSuccess?.(data, variables.value, context); },
        onError: (error, variables, context) => { if (current(scope)) callbacks?.onError?.(error, variables.value, context); },
        onSettled: (data, error, variables, context) => { if (current(scope)) callbacks?.onSettled?.(data, error, variables.value, context); },
      });
    },
    isAdding: current(scope) && add.isPending && add.variables?.scope === scope,
  };
}
