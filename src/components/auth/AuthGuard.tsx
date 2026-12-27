
import { Fragment, useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '@/contexts/AuthContext';
import { Loader2 } from 'lucide-react';
import { consumeNextOr, withNext } from '@/lib/next-redirect';
import { needsSecondStep } from '@/lib/auth/second-step';
import { t } from '@/lib/language';

interface AuthGuardProps {
  children: React.ReactNode;
  requireAuth?: boolean;
  redirectTo?: string;
}

export function AuthGuard({
  children,
  requireAuth = true,
  redirectTo = '/login'
}: AuthGuardProps) {
  const { user, session, loading } = useAuth();
  // A session that still needs its code is not signed in yet: private pages stay
  // closed and the login page stays open so the code can be entered.
  const signedIn = Boolean(user) && !needsSecondStep(session);
  const navigate = useNavigate();
  const location = useLocation();

  useEffect(() => {
    if (!loading) {
      if (requireAuth && !signedIn) {
        const here = location.pathname + location.search;
        navigate(withNext(redirectTo, here));
      } else if (!requireAuth && signedIn) {
        navigate(consumeNextOr('/dashboard'));
      }
    }
  }, [signedIn, loading, requireAuth, navigate, redirectTo, location]);

  if (loading) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-app-card text-app-ink">
        <p role="status" className="flex items-center gap-3 font-semibold"><Loader2 aria-hidden className="h-6 w-6 animate-spin" />{t('Loading…')}</p>
      </div>
    );
  }

  if (requireAuth && !signedIn) {
    return null;
  }

  if (!requireAuth && signedIn) {
    return null;
  }

  // A direct authenticated-owner change must discard private form selections,
  // even when the route and authenticated state stay the same.
  return <Fragment key={requireAuth ? user?.id : 'public'}>{children}</Fragment>;
}
