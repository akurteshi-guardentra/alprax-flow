import { Link } from 'react-router-dom';
import { StrKey } from '@stellar/stellar-sdk';
import { useStellarAccount } from '@/hooks/useStellarAccount';
import { StellarRecoveryStatus } from '@/components/transaction/StellarRecoveryStatus';
import { StellarPaymentReview } from '@/components/transaction/StellarPaymentReview';
import { testPaymentsEnabled } from '@/services/stellar/test-payments';

export default function Wallet() {
  const { publicKey, accountData, isLoading, balanceUnavailable, refreshBalance } = useStellarAccount();
  const validAddress = typeof publicKey === 'string' && StrKey.isValidEd25519PublicKey(publicKey);
  const native = accountData?.balances.find(item => item.asset_type === 'native');
  const amount = !balanceUnavailable && accountData?.account_id === publicKey
    && typeof native?.balance === 'string' && /^\d+(?:\.\d{1,7})?$/.test(native.balance)
    ? native.balance : null;
  return (
    <main className="min-h-screen bg-slate-950 text-white px-4 py-8 pb-28 sm:px-8">
      <div className="mx-auto max-w-2xl space-y-6">
        <Link to="/dashboard" className="inline-block py-3 underline">Back to dashboard</Link>
        <header><h1 className="text-3xl font-semibold">Wallet</h1>
          <p className="mt-2 text-slate-300">Stellar testnet · Test funds have no monetary value.</p></header>
        {isLoading ? <p role="status">Loading wallet…</p> : !validAddress ? (
          <p role="status">Wallet address unavailable. Return to your dashboard to check your account.</p>
        ) : (
          <>
            <section aria-label="XLM balance" className="rounded-2xl border border-slate-700 bg-slate-900 p-6">
              <h2 className="text-slate-300">Test XLM balance</h2>
              <p className="mt-2 text-3xl font-semibold break-all">{amount === null ? 'Balance unavailable' : `${amount} XLM`}</p>
              <button type="button" className="mt-4 min-h-11 rounded-lg border border-slate-500 px-4" onClick={() => void refreshBalance()}>Refresh balance</button>
            </section>
            <section aria-label="Receiving address" className="space-y-3">
              <h2 className="font-semibold">Your testnet address</h2>
              <p className="break-all rounded-lg bg-slate-900 p-4 font-mono text-sm">{publicKey}</p>
              <Link to="/receive-money" className="inline-flex min-h-11 items-center rounded-lg bg-blue-600 px-5 font-medium">Receive test XLM</Link>
            </section>
            {!testPaymentsEnabled && <section aria-label="Sending status">
              <button type="button" disabled className="min-h-11 rounded-lg bg-slate-800 px-5 text-slate-400">Send unavailable</button>
              <p className="mt-2 text-sm text-slate-300">Sending is being validated. No transfer can be submitted here yet.</p>
            </section>}
            <StellarRecoveryStatus source={publicKey} />
            <StellarPaymentReview source={publicKey} />
          </>
        )}
      </div>
    </main>
  );
}
