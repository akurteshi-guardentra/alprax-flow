import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useAuth } from "@/contexts/AuthContext";
import { HomeScreen } from "@/components/app/HomeScreen";
import { OnboardingFlow } from "@/components/onboarding/OnboardingFlow";
import { AbstractAccountService } from "@/services/account/AbstractAccountService";
import { t } from "@/lib/language";

const Loading = () => <p role="status" className="min-h-dvh bg-app-card p-6 text-app-muted">{t('Loading your account...')}</p>;

const Dashboard = () => {
  const { user, loading } = useAuth();
  if (loading || !user) return <Loading />;
  return <OwnedDashboard key={user.id} ownerId={user.id} />;
};

function OwnedDashboard({ ownerId }: { ownerId: string }) {
  const storageKey = `alprax:onboarding_completed:${ownerId}`;
  const active = useRef(false);
  useLayoutEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  const [view, setView] = useState<'checking' | 'welcome' | 'home'>(() => {
    try { return localStorage.getItem(storageKey) === 'true' ? 'home' : 'checking'; }
    catch { return 'checking'; }
  });

  const handleOnboardingComplete = () => {
    if (!active.current) return;
    // This is an owner-scoped presentation preference, not wallet-creation proof.
    try { localStorage.setItem(storageKey, 'true'); }
    catch { /* Continue in memory when browser storage is unavailable. */ }
    setView('home');
  };

  // A new phone or browser knows nothing about this person, so ask whether the account is already set up.
  useEffect(() => {
    if (view !== 'checking') return;
    let asking = true;
    AbstractAccountService.isReady(ownerId).then(
      ready => { if (asking) setView(ready ? 'home' : 'welcome'); },
      // Home says what is wrong and offers to try again; the welcome would claim setup isn't done.
      () => { if (asking) setView('home'); },
    );
    return () => { asking = false; };
  }, [view, ownerId]);

  if (view === 'checking') return <Loading />;
  if (view === 'welcome') {
    return <OnboardingFlow onComplete={handleOnboardingComplete} />;
  }

  return <HomeScreen onSetUp={() => setView('welcome')} />;
}

export default Dashboard;
