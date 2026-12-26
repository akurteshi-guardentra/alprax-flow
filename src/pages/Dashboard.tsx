import { useLayoutEffect, useRef, useState } from "react";
import { useAuth } from "@/contexts/AuthContext";
import { HomeScreen } from "@/components/app/HomeScreen";
import { OnboardingFlow } from "@/components/onboarding/OnboardingFlow";

const Dashboard = () => {
  const { user, loading } = useAuth();
  if (loading || !user) return <p role="status" className="min-h-dvh bg-app-card p-6 text-app-muted">Loading your account...</p>;
  return <OwnedDashboard key={user.id} ownerId={user.id} />;
};

function OwnedDashboard({ ownerId }: { ownerId: string }) {
  const storageKey = `alprax:onboarding_completed:${ownerId}`;
  const active = useRef(false);
  useLayoutEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  const [showOnboarding, setShowOnboarding] = useState(() => {
    try { return localStorage.getItem(storageKey) !== 'true'; }
    catch { return true; }
  });

  const handleOnboardingComplete = () => {
    if (!active.current) return;
    // This is an owner-scoped presentation preference, not wallet-creation proof.
    try { localStorage.setItem(storageKey, 'true'); }
    catch { /* Continue in memory when browser storage is unavailable. */ }
    setShowOnboarding(false);
  };
  if (showOnboarding) {
    return <OnboardingFlow onComplete={handleOnboardingComplete} />;
  }

  return <HomeScreen onSetUp={() => setShowOnboarding(true)} />;
}

export default Dashboard;
