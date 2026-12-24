import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { ArrowUpRight, ArrowDownRight, Clock, History } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import type { Database } from "@/integrations/supabase/types";

type Transaction = Database['public']['Tables']['stellar_transactions']['Row'];

export function ProfileTransactions() {
  const { user, loading: authLoading } = useAuth();
  const ownerId = !authLoading ? user?.id : undefined;
  const scope = useMemo(() => ({ ownerId }), [ownerId]);
  const committed = useRef<typeof scope | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{
    scope: typeof scope;
    status: 'loading' | 'ready' | 'error';
    transactions: Transaction[];
  } | null>(null);
  useLayoutEffect(() => {
    committed.current = scope;
    return () => { committed.current = null; };
  }, [scope]);

  useEffect(() => {
    if (!ownerId) return;
    let active = true;
    const current = () => active && committed.current === scope;
    setResult({ scope, status: 'loading', transactions: [] });
    const read = async () => {
      try {
        const { data: { user: verifiedUser }, error: authError } = await supabase.auth.getUser();
        if (!current()) return;
        if (authError || verifiedUser?.id !== ownerId) throw new Error('History owner unavailable');
        const { data, error } = await supabase.from('stellar_transactions').select('*')
          .eq('user_id', ownerId).order('created_at', { ascending: false }).limit(10);
        if (!current()) return;
        if (error || !Array.isArray(data) || data.some(row => !row || row.user_id !== ownerId || typeof row.id !== 'string' || !row.id)) {
          throw new Error('History unavailable');
        }
        if (new Set(data.map(row => row.id)).size !== data.length) throw new Error('Duplicate history rows');
        const { data: { user: finalUser }, error: finalAuthError } = await supabase.auth.getUser();
        if (!current()) return;
        if (finalAuthError || finalUser?.id !== ownerId) throw new Error('History owner changed');
        setResult({ scope, status: 'ready', transactions: data });
      } catch {
        if (current()) setResult({ scope, status: 'error', transactions: [] });
      }
    };
    void read();
    return () => { active = false; };
  }, [ownerId, scope, attempt]);

  const retry = () => {
    if (ownerId && committed.current === scope) setAttempt(value => value + 1);
  };
  if (authLoading || (ownerId && (result?.scope !== scope || result.status === 'loading'))) {
    return <div role="status" className="flex items-center justify-center py-8">
      <Clock className="h-8 w-8 animate-spin text-white/50" /><span>Loading transaction history...</span>
    </div>;
  }
  if (!ownerId || result?.scope !== scope || result.status === 'error') {
    return <Card className="glass-card p-8 text-center">
      <p role="alert">Transaction history unavailable</p>
      {ownerId && <Button onClick={retry}>Try again</Button>}
    </Card>;
  }
  if (result.transactions.length === 0) {
    return <Card className="glass-card p-8 text-center"><p className="text-white/70">No transactions yet</p></Card>;
  }
  return <div className="space-y-4">
    <h3 className="text-xl font-semibold text-white mb-4">Recent Transactions</h3>
    {result.transactions.map(tx => {
      const sent = tx.transaction_type === 'sent';
      const received = tx.transaction_type === 'received';
      const tone = sent ? 'text-red-400' : received ? 'text-green-400' : 'text-white/70';
      const validAmount = typeof tx.amount === 'number' && Number.isFinite(tx.amount) && tx.amount >= 0;
      const unit = typeof tx.from_asset === 'string' && /^[A-Za-z0-9]{1,12}$/.test(tx.from_asset) ? tx.from_asset : null;
      const amount = validAmount ? `${sent ? '-' : received ? '+' : ''}${tx.amount}` : 'Amount unavailable';
      const date = typeof tx.created_at === 'string' ? new Date(tx.created_at) : null;
      const status = ['completed', 'pending', 'processing', 'failed'].includes(tx.status) ? tx.status : 'unknown';
      const statusColor = status === 'completed' ? 'text-green-400' : status === 'failed' ? 'text-red-400' : status === 'pending' || status === 'processing' ? 'text-yellow-400' : 'text-white/70';
      return <Card key={tx.id} className="glass-card p-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            {sent ? <ArrowUpRight className={`h-5 w-5 ${tone}`} /> : received ? <ArrowDownRight className={`h-5 w-5 ${tone}`} /> : <History className={`h-5 w-5 ${tone}`} />}
            <div>
              <p className="font-medium text-white">{sent ? 'Sent to' : received ? 'Received from' : 'Transaction'}{' '}{typeof tx.recipient_name === 'string' ? tx.recipient_name : 'Unknown'}</p>
              <p className="text-sm text-white/70">{date && Number.isFinite(date.getTime()) ? date.toLocaleDateString() : 'Date unavailable'}</p>
              {typeof tx.memo === 'string' && tx.memo && <p className="text-xs text-white/50 mt-1">{tx.memo}</p>}
            </div>
          </div>
          <div className="text-right">
            <p className={`font-semibold ${tone}`}>{amount}{validAmount ? ` ${unit ?? '(unit unavailable)'}` : ''}</p>
            <p className={`text-xs ${statusColor}`}>{status}</p>
          </div>
        </div>
      </Card>;
    })}
  </div>;
}
