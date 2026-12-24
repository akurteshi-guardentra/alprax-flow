import { useState, useEffect, useCallback, useRef, useId } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { toast } from 'sonner';

interface PaymentStatus {
  orderId: string;
  status: 'pending' | 'processing' | 'completed' | 'failed';
  amount: number;
  currency: 'usd';
  updatedAt: string;
}
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const statuses: Record<string, PaymentStatus['status'] | undefined> = {
  pending: 'pending', processing: 'processing', paid: 'completed', completed: 'completed',
  failed: 'failed', payment_failed: 'failed', canceled: 'failed',
};
function validTimestamp(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/.exec(value);
  if (!match) return false;
  const [,year,month,day,hour,minute,second] = match;
  return +year >= 1970 && +month >= 1 && +month <= 12 && +day >= 1
    && +day <= new Date(Date.UTC(+year,+month,0)).getUTCDate()
    && +hour < 24 && +minute < 60 && +second < 60 && Number.isFinite(Date.parse(value));
}
function newerTimestamp(next: string, previous: string): boolean {
  const milliseconds = Date.parse(next) - Date.parse(previous);
  if (milliseconds !== 0) return milliseconds > 0;
  const fraction = (value: string) => Number((/\.(\d+)/.exec(value)?.[1] ?? '').padEnd(9, '0'));
  return fraction(next) > fraction(previous);
}
function parseStatus(value: unknown, orderId: string, ownerId: string): PaymentStatus | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  const status = typeof row.status === 'string' && Object.prototype.hasOwnProperty.call(statuses, row.status) ? statuses[row.status] : undefined;
  if (row.id !== orderId || row.user_id !== ownerId || !status
    || typeof row.amount !== 'number' || !Number.isSafeInteger(row.amount) || row.amount <= 0 || row.amount > 100000000
    || row.currency !== 'usd' || !validTimestamp(row.updated_at)) return null;
  return { orderId, status, amount: row.amount / 100, currency: 'usd', updatedAt: row.updated_at };
}

/** Legacy USD order display only; neither an order status nor a toast proves settlement. */
export function useRealTimePaymentStatus(orderId?: string) {
  const instanceId = useId();
  const [paymentStatus, setPaymentStatus] = useState<PaymentStatus | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [authRevision, setAuthRevision] = useState(0);
  const refresh = useRef<(() => Promise<void>) | undefined>();
  const invalidate = useRef<(() => void) | undefined>();
  useEffect(() => {
    const { data } = supabase.auth.onAuthStateChange(() => {
      invalidate.current?.();
      setPaymentStatus(null);
      setIsLoading(false);
      setAuthRevision(revision => revision + 1);
    });
    return () => { data.subscription.unsubscribe(); };
  }, []);

  useEffect(() => {
    let active = true;
    let latest: PaymentStatus | null = null;
    let requestVersion = 0;
    let channel: ReturnType<typeof supabase.channel> | undefined;
    const stop = () => { active = false; requestVersion++; refresh.current = undefined; };
    invalidate.current = stop;
    setPaymentStatus(null);
    setIsLoading(false);
    if (!orderId || !uuid.test(orderId)) return stop;
    const accept = (value: unknown, ownerId: string, notify: boolean) => {
      if (!active) return;
      const next = parseStatus(value, orderId, ownerId);
      if (!next || (latest && !newerTimestamp(next.updatedAt, latest.updatedAt))) return;
      const changed = latest?.status !== next.status;
      latest = next;
      setPaymentStatus(next);
      if (!notify || !changed) return;
      if (next.status === 'completed') toast.info('Payment recorded. Funding settlement still needs verification.');
      else if (next.status === 'failed') toast.error('Payment did not complete. Check its status before retrying.');
      else if (next.status === 'processing') toast.info('Payment is being processed...');
    };
    const start = async () => {
      setIsLoading(true);
      try {
        const { data, error } = await supabase.auth.getUser();
        if (!active) return;
        if (error || !data.user || !uuid.test(data.user.id)) { setIsLoading(false); return; }
        const ownerId = data.user.id;
        const fetchStatus = async () => {
          if (!active) return;
          const version = ++requestVersion;
          setIsLoading(true);
          try {
            const result = await supabase.from('orders').select('id,user_id,status,amount,currency,updated_at')
              .eq('id', orderId).eq('user_id', ownerId).single();
            if (active && version === requestVersion && !result.error) accept(result.data, ownerId, false);
          } catch { /* Preserve the last validated status; no raw service details. */ }
          finally { if (active && version === requestVersion) setIsLoading(false); }
        };
        refresh.current = fetchStatus;
        channel = supabase.channel(`payment-status-${orderId}-${instanceId}`)
          .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'orders', filter: `id=eq.${orderId}` },
            payload => accept(payload.new, ownerId, true)).subscribe();
        await fetchStatus();
      } catch { if (active) setIsLoading(false); }
    };
    void start();
    return () => {
      stop();
      if (channel) void supabase.removeChannel(channel);
    };
  }, [orderId, authRevision, instanceId]);
  const refetch = useCallback(async () => { await refresh.current?.(); }, []);
  return { paymentStatus: paymentStatus?.orderId === orderId ? paymentStatus : null,
    isLoading, refetch: orderId && uuid.test(orderId) ? refetch : undefined };
}
