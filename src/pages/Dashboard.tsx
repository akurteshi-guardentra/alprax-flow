
import { useLayoutEffect, useRef, useState } from "react";
import { motion } from "framer-motion";
import { useAuth } from "@/contexts/AuthContext";
import { DashboardHeader } from "@/components/dashboard/DashboardHeader";
import { BalanceCard } from "@/components/dashboard/BalanceCard";
import { QuickActionsGrid } from "@/components/dashboard/QuickActionsGrid";
import { EnhancedTransactionList } from "@/components/transaction/EnhancedTransactionList";
import { OnboardingFlow } from "@/components/onboarding/OnboardingFlow";
import { BackButton } from "@/components/ui/back-button";

const Dashboard = () => {
  const { user, loading } = useAuth();
  if (loading || !user) return <p role="status">Loading your account...</p>;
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

  return (
    <div className="min-h-screen modern-gradient">
      <div className="container mx-auto px-4 py-6 lg:py-8 max-w-6xl">
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          className="space-y-6 lg:space-y-8"
        >
          <div className="flex items-center gap-4">
            <BackButton 
              to="/welcome"
              variant="ghost"
              className="text-white/70 hover:text-white hover:bg-white/10"
            />
            <div className="flex-1">
              <DashboardHeader />
            </div>
          </div>
          
          <div className="grid gap-6 lg:gap-8 lg:grid-cols-3">
            <div className="lg:col-span-2 space-y-6 lg:space-y-8 flex flex-col">
              <BalanceCard />
              <EnhancedTransactionList />
            </div>
            
            <div className="space-y-6 lg:space-y-8 flex flex-col items-center lg:items-start">
              <QuickActionsGrid />
            </div>
          </div>
        </motion.div>
      </div>
    </div>
  );
};

export default Dashboard;
