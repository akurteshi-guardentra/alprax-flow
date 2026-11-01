import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/contexts/AuthContext';
import { supabase } from '@/integrations/supabase/client';
import { toast } from 'sonner';
import type { Database } from '@/integrations/supabase/types';

type Rule = Database['public']['Tables']['payment_rules']['Row'];
function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}
function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= 200 && !Array.from(value).some(character => { const code = character.charCodeAt(0); return code < 32 || code === 127; }) ? value : null;
}
function project(rule: Rule) {
  const action = record(rule.action_config);
  const trigger = record(rule.trigger_config);
  const amount = action?.amount;
  const currency = action?.currency;
  const email = text(action?.recipient_email);
  const next = rule.next_trigger_at;
  return {
    id: rule.id,
    name: text(rule.rule_name), type: text(rule.rule_type),
    amount: typeof amount === 'number' && Number.isFinite(amount) && amount > 0 ? amount : null,
    currency: typeof currency === 'string' && /^[A-Z]{3}$/.test(currency) ? currency : null,
    recipientEmail: email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null,
    frequency: text(trigger?.frequency),
    nextTriggerAt: typeof next === 'string' && Number.isFinite(Date.parse(next)) ? next : null,
    executionCount: Number.isSafeInteger(rule.execution_count) && rule.execution_count >= 0 ? rule.execution_count : null,
  };
}
export function useAutoPayRules() {
  const { user, loading } = useAuth();
  const ownerId = !loading ? user?.id : undefined;
  const scope = useMemo(() => ({ ownerId }), [ownerId]);
  const committed = useRef<typeof scope | null>(null);
  const pending = useRef<object | null>(null);
  const [savingScope, setSavingScope] = useState<typeof scope | null>(null);
  useLayoutEffect(() => {
    committed.current = scope;
    pending.current = null;
    return () => { committed.current = null; pending.current = null; };
  }, [scope]);
  const current = () => !!ownerId && committed.current === scope;
  const verify = async () => {
    if (!current()) throw new Error('Rule owner unavailable');
    const { data: { user: verified }, error } = await supabase.auth.getUser();
    if (!current() || error || verified?.id !== ownerId) throw new Error('Rule owner unavailable');
  };
  const client = useQueryClient();
  const queryKey = ['payment-rules', ownerId];
  const query = useQuery({
    queryKey, enabled: !!ownerId,
    queryFn: async () => {
      await verify();
      if (!current()) throw new Error('Rule owner changed');
      const { data, error } = await supabase.from('payment_rules').select('*')
        .eq('user_id', ownerId).eq('is_active', true).order('created_at', { ascending: false });
      if (!current() || error || !Array.isArray(data) || data.some(rule => !rule || rule.user_id !== ownerId || rule.is_active !== true || typeof rule.id !== 'string' || !rule.id)) throw new Error('Rules unavailable');
      if (new Set(data.map(rule => rule.id)).size !== data.length) throw new Error('Rules unavailable');
      await verify();
      if (!current()) throw new Error('Rule owner changed');
      return { ownerId, rules: data.map(project) };
    },
  });
  const rules = ownerId && query.data?.ownerId === ownerId ? query.data.rules : [];
  const refetchRules = async () => {
    if (!current()) return;
    await query.refetch();
    if (!current()) return;
  };
  const deactivateRule = async (id: string) => {
    if (!current() || pending.current || !rules.some(rule => rule.id === id)) return false;
    const operation = {};
    pending.current = operation;
    setSavingScope(scope);
    try {
      await verify();
      if (!current()) return false;
      const { data, error } = await supabase.from('payment_rules').update({ is_active: false })
        .eq('user_id', ownerId).eq('id', id).select('id,user_id,is_active').maybeSingle();
      if (!current()) return false;
      if (error || data?.id !== id || data.user_id !== ownerId || data.is_active !== false) throw new Error('Rule update unavailable');
      await verify();
      if (!current()) return false;
      await client.invalidateQueries({ queryKey, exact: true });
      if (!current()) return false;
      toast.success('Rule disabled');
      return true;
    } catch {
      if (current()) toast.error('Failed to disable rule');
      return false;
    } finally {
      if (current() && pending.current === operation) { pending.current = null; setSavingScope(null); }
    }
  };
  return {
    rules, refetchRules, deactivateRule,
    isSaving: savingScope === scope,
    isLoading: loading || (!!ownerId && (query.isLoading || (query.data?.ownerId !== ownerId && query.isFetching))),
    error: !ownerId || query.isError,
  };
}
