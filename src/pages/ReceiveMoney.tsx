import { useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import QRCode from 'qrcode';
import { AppButton, Column, Screen, TopBar } from '@/components/app/ui';
import { useAuth } from '@/contexts/AuthContext';
import { useStellarAccount } from '@/hooks/useStellarAccount';
import { payLink } from '@/lib/pay-link';
import { copyText, shareText } from '@/lib/share';

function CodeImage({ value }: { value: string }) {
  const { size, path } = useMemo(() => {
    const { modules } = QRCode.create(value, { errorCorrectionLevel: 'M' });
    let cells = '';
    for (let y = 0; y < modules.size; y++) for (let x = 0; x < modules.size; x++) if (modules.get(y, x)) cells += `M${x} ${y}h1v1h-1z`;
    return { size: modules.size, path: cells };
  }, [value]);
  return (
    <svg role="img" aria-label="Your code" data-link={value} viewBox={`-4 -4 ${size + 8} ${size + 8}`} shapeRendering="crispEdges" className="w-full max-w-[232px] rounded-xl bg-white">
      <path fill="#0B1533" d={path} />
    </svg>
  );
}

const ReceiveMoney = () => {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { publicKey, isLoading, accountsUnavailable } = useStellarAccount();
  const email = user?.email;
  const first: unknown = user?.user_metadata?.first_name, last: unknown = user?.user_metadata?.last_name;
  const name = [first, last].filter(part => typeof part === 'string' && part).join(' ');
  const ready = !!publicKey && !!email;

  return (
    <Screen>
      <TopBar title="Receive" onBack={() => navigate('/dashboard')} />
      <Column className="flex flex-1 flex-col justify-between gap-8 pb-[calc(2rem+env(safe-area-inset-bottom))] pt-1">
        {!ready ? (
          isLoading && !publicKey ? <p role="status" className="text-app-muted">Loading your code…</p>
            : accountsUnavailable || !email ? <p role="alert">We can't show your code right now. Please try again in a moment.</p>
            : <>
              <p>Your account isn't ready to get money yet. Finish setting it up first.</p>
              <AppButton onClick={() => navigate('/dashboard')}>Back to home</AppButton>
            </>
        ) : <>
          <div className="space-y-5">
            <h2 className="text-[26px] font-bold leading-8 tracking-tight">Get money from anyone on Alprax</h2>
            <div className="flex flex-col items-center gap-4 rounded-2xl bg-app-surface px-4 py-5 text-center">
              <CodeImage value={payLink(email)} />
              <div className="w-full">
                {name && <p className="break-words text-lg font-semibold tracking-tight">{name}</p>}
                <p className="break-words text-app-muted">{email}</p>
              </div>
            </div>
            <p className="text-app-muted">They scan this code or open your link. Both show your email, so share them only with people you know.</p>
            <p className="text-sm text-app-muted">Test money only for now. Real transfers aren't open yet.</p>
          </div>
          <div className="space-y-3">
            <AppButton onClick={() => void shareText('Send me money with Alprax', payLink(email), 'Link copied')}>Share my link</AppButton>
            <AppButton tone="secondary" onClick={() => void copyText(email, 'Email copied')}>Copy my email</AppButton>
          </div>
        </>}
      </Column>
    </Screen>
  );
};

export default ReceiveMoney;
