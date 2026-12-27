import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/contexts/AuthContext';
import { supabase } from '@/integrations/supabase/client';

export type AlertRule = 'large_payment' | 'just_below' | 'many_payments' | 'many_recipients' | 'high_total' | 'pass_through' | 'many_senders';
export interface PaymentAlert {
  id: string; rule: AlertRule; state: 'open' | 'paused' | 'fine'; hits: number; first_at: string; last_at: string;
  email: string | null; name: string | null; mine: boolean;
  payments: { at: string; state: 'reserved' | 'confirmed' | 'failed' | 'expired'; out: boolean; cents: number; other: string }[];
  decisions: { at: string; decision: 'fine' | 'pause'; note: string; by: string | null }[];
}

/** 'none' for everyone but the few people who review payments. */
export function useReviewAccess() {
  const { user, loading } = useAuth();
  const ownerId = loading ? undefined : user?.id;
  const { data, isError } = useQuery({
    queryKey: ['review-access', ownerId],
    enabled: !!ownerId,
    retry: 1,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('my_review_access');
      if (error || (data !== 'none' && data !== 'code_needed' && data !== 'ok')) throw new Error('Review access unavailable');
      return { ownerId, access: data as 'none' | 'code_needed' | 'ok' };
    },
  });
  return { access: ownerId && data?.ownerId === ownerId ? data.access : undefined, failed: isError };
}

/** The server gives alerts only to a reviewer who signed in with a code. */
export function usePaymentAlerts(open: boolean) {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const key = ['payment-alerts', user?.id];
  const { data, isError, refetch } = useQuery({
    queryKey: key,
    enabled: open && !!user?.id,
    retry: 1, staleTime: 0, gcTime: 0,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('payment_alerts');
      if (error || !Array.isArray(data)) throw new Error('Alerts unavailable');
      return data as unknown as PaymentAlert[];
    },
  });
  const decide = async (id: string, decision: 'fine' | 'pause', note: string) => {
    const { error } = await supabase.rpc('decide_payment_alert', { p_alert: id, p_decision: decision, p_note: note });
    await queryClient.invalidateQueries({ queryKey: key });
    if (error) throw new Error('Decision not saved');
  };
  return { alerts: data, failed: isError, retry: refetch, decide };
}
