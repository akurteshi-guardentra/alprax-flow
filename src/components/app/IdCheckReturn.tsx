import type { ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useAuth } from '@/contexts/AuthContext';
import { t } from '@/lib/language';
import { Screen } from './ui';

/** After an ID check that was started in the phone app, its page ends on our website, where nobody is signed in. */
export function IdCheckReturn({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();
  const [params] = useSearchParams();
  if (loading || user || !params.has('verificationSessionId')) return <>{children}</>;
  return <Screen title={t("That's all for now")}><p role="status">{t('Close this page and go back to Alprax. You see the result there.')}</p></Screen>;
}
