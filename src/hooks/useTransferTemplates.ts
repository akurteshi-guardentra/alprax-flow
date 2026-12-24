import { useLayoutEffect, useMemo, useRef } from 'react';
import { useQuery, useMutation, useQueryClient, type MutateOptions } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { toast } from 'sonner';

export interface TransferTemplate {
  id: string;
  user_id: string;
  name: string;
  recipient_id: string;
  amount: number;
  currency: string;
  frequency?: 'once' | 'weekly' | 'monthly' | 'quarterly';
  scheduled_day?: number;
  next_transfer_date?: string;
  created_at: string;
}

type NewTemplate = Omit<TransferTemplate, 'id' | 'user_id' | 'created_at'>;
type TemplateUpdate = Partial<TransferTemplate> & { id: string };
type OwnerScope = { ownerId: string | null };
type Owned<T> = { scope: OwnerScope; value: T };
type TemplateRow = TransferTemplate & { favorite_recipients: { recipient_name: string; user_id: string } };
const editableFields = new Set(['name', 'recipient_id', 'amount', 'currency', 'frequency', 'scheduled_day', 'next_transfer_date']);

export function useTransferTemplates() {
  const queryClient = useQueryClient();
  const { user, loading } = useAuth();
  const ownerId = !loading ? user?.id ?? null : null;
  // Identity, not just the owner string, invalidates callbacks across A -> B -> A.
  const scope = useMemo<OwnerScope>(() => ({ ownerId }), [ownerId]);
  const committed = useRef<OwnerScope | null>(null);
  useLayoutEffect(() => {
    committed.current = scope;
    return () => { committed.current = null; };
  }, [scope]);
  const isCurrent = (origin: OwnerScope) => !!origin.ownerId && committed.current === origin;
  const assertCurrent = (origin: OwnerScope) => {
    if (!isCurrent(origin)) throw new Error('Account changed');
  };
  const verifyOwner = async (origin: OwnerScope): Promise<string> => {
    assertCurrent(origin);
    const { data, error } = await supabase.auth.getUser();
    assertCurrent(origin);
    if (error || !origin.ownerId || data.user?.id !== origin.ownerId) throw new Error('Account verification failed');
    return origin.ownerId;
  };
  const verifyRecipient = async (origin: OwnerScope, recipientId: string) => {
    if (typeof recipientId !== 'string' || !recipientId.trim()) throw new Error('A recipient is required');
    const owner = await verifyOwner(origin);
    const { data, error } = await supabase.from('favorite_recipients').select('id, user_id')
      .eq('id', recipientId).eq('user_id', owner).maybeSingle();
    assertCurrent(origin);
    if (error || !data || data.id !== recipientId || data.user_id !== owner) throw new Error('Recipient unavailable for this account');
  };
  const query = useQuery({
    queryKey: ['transfer-templates', ownerId],
    enabled: !!ownerId,
    queryFn: async () => {
      const owner = await verifyOwner(scope);
      const { data, error } = await supabase.from('transfer_templates')
        .select('*, favorite_recipients!inner(recipient_name, user_id)')
        .eq('user_id', owner).eq('favorite_recipients.user_id', owner)
        .order('created_at', { ascending: false }).returns<TemplateRow[]>();
      assertCurrent(scope);
      if (error || (data ?? []).some(row => row.user_id !== owner || row.favorite_recipients?.user_id !== owner)) {
        throw new Error('Unable to read templates for this account');
      }
      return { ownerId: owner, templates: data ?? [] };
    },
  });

  const success = (origin: OwnerScope, message: string) => {
    // A completed write still invalidates its originating cache after navigation.
    void queryClient.invalidateQueries({ queryKey: ['transfer-templates', origin.ownerId], exact: true });
    if (!isCurrent(origin)) return;
    toast.success(message);
  };
  const failure = (origin: OwnerScope, message: string) => {
    if (isCurrent(origin)) toast.error(message);
  };
  const add = useMutation({
    mutationFn: async ({ scope: origin, value }: Owned<NewTemplate>) => {
      if (Object.keys(value).some(key => !editableFields.has(key))) throw new Error('Unsupported template field');
      await verifyRecipient(origin, value.recipient_id);
      const owner = await verifyOwner(origin);
      const { data, error } = await supabase.from('transfer_templates')
        .insert([{ ...value, user_id: owner }]).select().single();
      if (error || !data || data.user_id !== owner) throw new Error('Unable to add template');
      return data;
    },
    onSuccess: (_data, variables) => success(variables.scope, 'Transfer template created successfully'),
    onError: (_error, variables) => failure(variables.scope, 'Failed to create transfer template'),
  });
  const update = useMutation({
    mutationFn: async ({ scope: origin, value: { id, ...updates } }: Owned<TemplateUpdate>) => {
      if (Object.keys(updates).some(key => !editableFields.has(key))) throw new Error('Unsupported template field');
      if (Object.prototype.hasOwnProperty.call(updates, 'recipient_id')) await verifyRecipient(origin, updates.recipient_id);
      const owner = await verifyOwner(origin);
      const { data, error } = await supabase.from('transfer_templates')
        .update(updates).eq('id', id).eq('user_id', owner).select().single();
      if (error || !data || data.user_id !== owner || data.id !== id) throw new Error('Unable to update template');
      return data;
    },
    onSuccess: (_data, variables) => success(variables.scope, 'Transfer template updated successfully'),
    onError: (_error, variables) => failure(variables.scope, 'Failed to update transfer template'),
  });
  const remove = useMutation({
    mutationFn: async ({ scope: origin, value: id }: Owned<string>) => {
      const owner = await verifyOwner(origin);
      const { error } = await supabase.from('transfer_templates').delete().eq('id', id).eq('user_id', owner);
      if (error) throw new Error('Unable to delete template');
    },
    onSuccess: (_data, variables) => success(variables.scope, 'Transfer template deleted successfully'),
    onError: (_error, variables) => failure(variables.scope, 'Failed to delete transfer template'),
  });
  function options<TData, TValue>(origin: OwnerScope, callbacks?: MutateOptions<TData, Error, TValue>): MutateOptions<TData, Error, Owned<TValue>> {
    return {
      onSuccess: (data, variables, context) => { if (isCurrent(origin)) callbacks?.onSuccess?.(data, variables.value, context); },
      onError: (error, variables, context) => { if (isCurrent(origin)) callbacks?.onError?.(error, variables.value, context); },
      onSettled: (data, error, variables, context) => { if (isCurrent(origin)) callbacks?.onSettled?.(data, error, variables.value, context); },
    };
  }
  const templates = ownerId && query.data?.ownerId === ownerId ? query.data.templates : undefined;
  return {
    templates,
    isLoading: loading || (!!ownerId && (query.isLoading || (!templates && query.isFetching))),
    addTemplate: (value: NewTemplate, callbacks?: MutateOptions<Awaited<ReturnType<typeof add.mutateAsync>>, Error, NewTemplate>) => {
      add.mutate({ scope, value }, options(scope, callbacks));
    },
    isAdding: isCurrent(scope) && add.isPending && add.variables?.scope === scope,
    updateTemplate: (value: TemplateUpdate, callbacks?: MutateOptions<Awaited<ReturnType<typeof update.mutateAsync>>, Error, TemplateUpdate>) => {
      update.mutate({ scope, value }, options(scope, callbacks));
    },
    isUpdating: isCurrent(scope) && update.isPending && update.variables?.scope === scope,
    deleteTemplate: (value: string, callbacks?: MutateOptions<void, Error, string>) => {
      remove.mutate({ scope, value }, options(scope, callbacks));
    },
    isDeleting: isCurrent(scope) && remove.isPending && remove.variables?.scope === scope,
  };
}
