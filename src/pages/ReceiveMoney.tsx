import { useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import QRCode from 'qrcode';
import { Actions, AppButton, Screen } from '@/components/app/ui';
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
    <svg role="img" aria-label="Your code" data-link={value} viewBox={`-4 -4 ${size + 8} ${size + 8}`} shapeRendering="crispEdges" className="mx-auto w-[min(232px,64%)] rounded-[26px] border-2 border-app-line bg-white">
      <path fill="#3b1a3f" d={path} />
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
    <Screen title="Get money" sub="From anyone on Alprax." onBack={() => navigate('/dashboard')}>
      {!ready ? (
        isLoading && !publicKey ? <p role="status">Loading your code…</p>
          : accountsUnavailable || !email ? <p role="alert">We can't show your code right now. Please try again in a moment.</p>
          : <>
            <p>Your account isn't ready to get money yet. Finish setting it up first.</p>
            <Actions><AppButton onClick={() => navigate('/dashboard')}>Go to Home</AppButton></Actions>
          </>
      ) : <>
        <CodeImage value={payLink(email)} />
        <div className="mt-3 text-center">
          {name && <p className="text-lg font-bold [overflow-wrap:anywhere]">{name}</p>}
          <p className="[overflow-wrap:anywhere]">{email}</p>
          <p className="mt-2 text-[15px] text-app-muted">They scan this code or open your link. Both show your email, so share them only with people you know. Test money only for now.</p>
        </div>
        <Actions>
          <AppButton onClick={() => void shareText('Send me money with Alprax', payLink(email), 'Link copied')}>Share my link</AppButton>
          <AppButton tone="secondary" onClick={() => void copyText(email, 'Email copied')}>Copy my email</AppButton>
        </Actions>
      </>}
    </Screen>
  );
};

export default ReceiveMoney;
