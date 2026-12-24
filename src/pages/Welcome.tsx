import { useNavigate } from 'react-router-dom';
import { AppButton, Column, Screen } from '@/components/app/ui';
import { RoutesMap } from '@/components/app/RoutesMap';
import { getNextParam, withNext } from '@/lib/next-redirect';

const Welcome = () => {
  const navigate = useNavigate();
  const go = (path: string) => {
    const next = getNextParam();
    navigate(next ? withNext(path, next) : path);
  };
  return (
    <Screen tone="navy">
      <Column className="flex h-[52px] items-center pt-3"><p className="text-[26px] font-bold tracking-tight">Alprax</p></Column>
      <RoutesMap />
      <Column className="flex flex-1 flex-col justify-between gap-8 pb-[calc(2rem+env(safe-area-inset-bottom))] pt-2">
        <div>
          <h1 className="text-[38px] font-bold leading-[1.1] tracking-[-0.03em]">Send money home.<br />And back.</h1>
          <p className="mt-3 text-app-navy-muted">Euros or dollars, straight to family. You see the full cost before you send.</p>
        </div>
        <div className="space-y-3">
          <p className="text-sm text-app-navy-muted">This is a preview with test money. Real transfers aren't open yet.</p>
          <AppButton tone="white" onClick={() => go('/signup')}>Create account</AppButton>
          <AppButton tone="navy" onClick={() => go('/login')}>Sign in</AppButton>
        </div>
      </Column>
    </Screen>
  );
};

export default Welcome;
