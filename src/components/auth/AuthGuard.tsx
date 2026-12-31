
import { Fragment, useEffect, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '@/contexts/AuthContext';
import { Loader2 } from 'lucide-react';
import { getNextParam, withNext } from '@/lib/next-redirect';
import { forgetPayLink, keepPayLink } from '@/lib/pay-link';
import { needsSecondStep } from '@/lib/auth/second-step';
import { t } from '@/lib/language';
import { TERMS } from '@/lib/terms';
import { TermsGate } from './TermsGate';
import { toast } from 'sonner';

interface AuthGuardProps {
  children: React.ReactNode;
  requireAuth?: boolean;
  redirectTo?: string;
}

/** Open without agreeing to the terms: nobody has to agree to get their data, leave or ask us something. */
const WITHOUT_TERMS = ['/profile/data', '/help/write'];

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
  const wasIn = useRef(false);

  useEffect(() => {
    if (!loading) {
      if (requireAuth && !signedIn) {
        // After signing out, the next person starts at Home and not on this page.
        if (wasIn.current) { wasIn.current = false; forgetPayLink(); navigate(redirectTo); return; }
        keepPayLink(location.pathname, location.hash);
        if (new URLSearchParams(location.hash.slice(1)).get('error_code') === 'otp_expired') {
          toast.info(t('This link was already used or is too old. Sign in, or ask for a new one.'), { id: 'old-link', duration: 10_000 });
        }
        navigate(withNext(redirectTo, location.pathname + location.search));
      } else if (!requireAuth && signedIn) {
        // From this page's own address: the browser's may already show the next page while that one loads.
        navigate(getNextParam(location.search) ?? '/dashboard', { replace: true });
      }
      wasIn.current = signedIn;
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
  const asks = TERMS && requireAuth && user && !WITHOUT_TERMS.includes(location.pathname);
  return <Fragment key={requireAuth ? user?.id : 'public'}>
    {asks ? <TermsGate ownerId={user.id} version={TERMS.version}>{children}</TermsGate> : children}
  </Fragment>;
}
