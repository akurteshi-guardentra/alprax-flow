import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { browserWalletDependencies, readAuthenticatedTestnetRecovery } from '@/services/stellar/authenticated-wallet';
import { checkTestPayment, testPaymentsEnabled } from '@/services/stellar/test-payments';

type Recovery = NonNullable<Awaited<ReturnType<typeof readAuthenticatedTestnetRecovery | typeof checkTestPayment>>>;

export function StellarRecoveryStatus({ source }: { source: string }) {
  const { user, loading } = useAuth();
  const owner = loading ? null : user?.id;
  const scope = useMemo(() => ({ owner, source }), [owner, source]);
  const current = useRef<typeof scope | null>(null);
  const [state, setState] = useState<{ scope: typeof scope; message: string; busy: boolean; receipt?: Recovery } | null>(null);
  const flight = useRef<typeof scope | null>(null);
  useLayoutEffect(() => {
    current.current = scope;
    return () => { if (current.current === scope) current.current = null; };
  }, [scope]);
  const check = async () => {
    if (!owner || current.current !== scope || flight.current === scope) return;
    flight.current = scope;
    setState({ scope, message: 'Checking payment status…', busy: true });
    const assertSelectedAccount = () => {
      if (current.current !== scope) throw new Error('Wallet changed');
    };
    try {
      const result = testPaymentsEnabled
        ? await checkTestPayment(owner, source, assertSelectedAccount, new AbortController().signal)
        : await readAuthenticatedTestnetRecovery(owner, source, browserWalletDependencies(assertSelectedAccount));
      assertSelectedAccount();
      const message = result === null ? 'No saved payment attempt on this browser.'
        : result.confirmation.status === 'confirmed' ? 'Payment confirmed on Stellar testnet.'
        : result.confirmation.status === 'failed' ? 'Payment failed on Stellar testnet.'
        : result.confirmation.status === 'expired' || result.confirmation.status === 'absent' ? 'The last payment was not sent. You can send it again.'
        : 'Payment outcome is not yet confirmed. Do not send again.';
      setState({ scope, message, busy: false,
        receipt: result && ['confirmed', 'failed'].includes(result.confirmation.status) ? result : undefined });
    } catch {
      if (current.current === scope) setState({ scope, message: 'Payment status unavailable. Do not send again until its status is checked.', busy: false });
    } finally { if (flight.current === scope) flight.current = null; }
  };
  const visible = state?.scope === scope ? state : null;
  if (!owner) return null;
  return <section aria-label="Payment recovery" className="space-y-2">
    <button type="button" disabled={visible?.busy} onClick={() => void check()}
      className="min-h-11 rounded-lg border border-slate-500 px-4 disabled:opacity-50">Check payment status</button>
    {visible && <p role="status" className="text-sm text-slate-300">{visible.message}</p>}
    {visible?.receipt && <section aria-label="Recovered payment details" className="min-w-0 rounded-lg border border-slate-600 p-3">
      <h3 className="font-medium">Testnet payment details</h3>
      <dl className="mt-2 space-y-2 text-sm">
        <div><dt className="text-slate-400">Amount</dt><dd>{visible.receipt.attempt.amount} XLM</dd></div>
        <div><dt className="text-slate-400">Recipient</dt><dd className="break-all select-all">{visible.receipt.attempt.destination}</dd></div>
        <div><dt className="text-slate-400">Transaction hash</dt><dd className="break-all select-all">{visible.receipt.attempt.hash}</dd></div>
        <div><dt className="text-slate-400">Ledger</dt><dd>{'ledger' in visible.receipt.confirmation && visible.receipt.confirmation.ledger}</dd></div>
      </dl>
      <p className="mt-3 text-sm text-slate-300">Test funds only. The network has settled this payment.</p>
    </section>}
  </section>;
}
