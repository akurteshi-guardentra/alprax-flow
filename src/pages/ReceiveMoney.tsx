import { useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import QRCode from 'qrcode';
import { Actions, AppButton, Screen } from '@/components/app/ui';
import { useAuth } from '@/contexts/AuthContext';
import { useUsername } from '@/hooks/useUsername';
import { useStellarAccount } from '@/hooks/useStellarAccount';
import { payLink } from '@/lib/pay-link';
import { copyText, shareText } from '@/lib/share';
import { t } from '@/lib/language';

function CodeImage({ value }: { value: string }) {
  const { size, path } = useMemo(() => {
    const { modules } = QRCode.create(value, { errorCorrectionLevel: 'M' });
    let cells = '';
    for (let y = 0; y < modules.size; y++) for (let x = 0; x < modules.size; x++) if (modules.get(y, x)) cells += `M${x} ${y}h1v1h-1z`;
    return { size: modules.size, path: cells };
  }, [value]);
  return (
    <svg role="img" aria-label={t('Your code')} data-link={value} viewBox={`-4 -4 ${size + 8} ${size + 8}`} shapeRendering="crispEdges" className="mx-auto w-[min(232px,64%)] rounded-[26px] border-2 border-app-line bg-white">
      <path fill="#3b1a3f" d={path} />
    </svg>
  );
}

const ReceiveMoney = () => {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { publicKey, isLoading, accountsUnavailable } = useStellarAccount();
  const { username, failed } = useUsername();
  const email = user?.email;
  // The username keeps the email private, so wait until it's known whether there is one.
  const known = username !== undefined || failed;
  const handle = username ? `@${username}` : email;
  const first: unknown = user?.user_metadata?.first_name, last: unknown = user?.user_metadata?.last_name;
  const name = [first, last].filter(part => typeof part === 'string' && part).join(' ');
  const ready = !!publicKey && !!handle && known;

  return (
    <Screen title={t('Get money')} sub={t('From anyone on Alprax.')} onBack={() => navigate('/dashboard')}>
      {!ready ? (
        (isLoading && !publicKey) || (publicKey && email && !known) ? <p role="status">{t('Loading your code…')}</p>
          : accountsUnavailable || !email ? <p role="alert">{t("We can't show your code right now. Please try again in a moment.")}</p>
          : <>
            <p>{t("Your account isn't ready to get money yet. Finish setting it up first.")}</p>
            <Actions><AppButton onClick={() => navigate('/dashboard')}>{t('Go to Home')}</AppButton></Actions>
          </>
      ) : <>
        <CodeImage value={payLink(handle)} />
        <div className="mt-3 text-center">
          {name && <p className="text-lg font-bold [overflow-wrap:anywhere]">{name}</p>}
          <p className="[overflow-wrap:anywhere]">{handle}</p>
          <p className="mt-2 text-[15px] text-app-muted">{username ? t('They scan this code, open your link or type your username. Your email stays private.') : t('They scan this code or open your link. Both show your email, so share them only with people you know.')} {t('Test money only for now.')}</p>
        </div>
        <Actions>
          <AppButton onClick={() => void shareText(t('Send me money with Alprax'), payLink(handle), t('Link copied'))}>{t('Share my link')}</AppButton>
          <AppButton tone="secondary" onClick={() => void copyText(handle, username ? t('Username copied') : t('Email copied'))}>{username ? t('Copy my username') : t('Copy my email')}</AppButton>
        </Actions>
      </>}
    </Screen>
  );
};

export default ReceiveMoney;
