import { appBasePath } from '@/lib/app-base';
import ResetPassword from './pages/ResetPassword';

import React, { useEffect, useLayoutEffect } from "react";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Navigate, Routes, Route, useLocation } from "react-router-dom";
import { AuthProvider, useAuth } from "@/contexts/AuthContext";
import { AuthGuard } from "@/components/auth/AuthGuard";
import GlobalErrorBoundary from "@/components/error/GlobalErrorBoundary";
import { LoadingProvider } from "@/components/ui/LoadingManager";
import { ConnectionStatus } from "@/components/ui/ConnectionStatus";
import { MobileBottomNav } from "@/components/MobileBottomNav";
import { PerformanceInfo } from "@/components/ui/performance-info";
import { DeviceInfoPanel } from "@/components/mobile/DeviceInfoPanel";
import { ProductionDebugPanel } from "@/components/debug/ProductionDebugPanel";
import { InstallPrompt } from "@/components/ui/InstallPrompt";
import { UpdatePrompt } from "@/components/ui/UpdatePrompt";
import { authService } from "@/services/AuthService";
import { errorTracker } from "@/utils/error-tracking";
import { performanceMonitor } from "@/utils/performance";
import { ENV } from "@/config/environment";
import { useIsMobile } from "@/hooks/use-mobile";
import Welcome from "./pages/Welcome";
import Login from "./pages/Login";
import Signup from "./pages/Signup";
import Dashboard from "./pages/Dashboard";
import Profile from "./pages/Profile";
import ModernPayments from "./pages/ModernPayments"; // The actual send money form
import Payments from "./pages/Payments"; // Payment methods management
import SendMoney from "./pages/SendMoney"; // Simple send money page
import History from "./pages/History";
import Receipt from "./pages/Receipt";
import ReceiveMoney from "./pages/ReceiveMoney"; // Simple receive money page
import RequestMoney from "./pages/RequestMoney";
import AddFunds from "./pages/AddFunds";
import Contacts from "./pages/Contacts";
import Settings from "./pages/Settings";
import SignInSafety from "./pages/SignInSafety";
import Notifications from "./pages/Notifications";
import ForgotPassword from "./pages/ForgotPassword";
import { setMe } from "@/components/app/scenery/looks";
import { landOf } from "@/lib/land";
import { setMoneyLocale } from "@/lib/transfer-display";
import Help from "./pages/Help";
import Setup2FA from "./pages/Setup2FA";
import BiometricAuthSetup from "./pages/BiometricAuthSetup";
import KYC from "./pages/KYC";
import Analytics from "./pages/Analytics";
import SystemHealth from "./pages/SystemHealth";
import TestDashboard from "./pages/TestDashboard";
import MultiUserTesting from "./pages/MultiUserTesting";
import AutoPay from "./pages/AutoPay";
import NotFound from "./pages/NotFound";
import Wallet from "./pages/Wallet";
import OAuthConsent from "./pages/OAuthConsent";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 2,
      retryDelay: 1000,
      staleTime: 5 * 60 * 1000, // 5 minutes
      refetchOnWindowFocus: false,
    },
  },
});

/** Pages in the new look, which carry the menu on computers as well. */
const REDESIGNED = ['/dashboard', '/send-money', '/receive-money', '/history', '/profile', '/help', '/contacts', '/kyc', '/add-funds', '/setup-2fa'];

const RouteAwareMobileNav: React.FC<{ isMobile: boolean }> = ({ isMobile }) => {
  const { pathname } = useLocation();
  const { user } = useAuth();
  const redesigned = REDESIGNED.some(path => pathname === path || pathname.startsWith(`${path}/`));
  if (!user || (!isMobile && !redesigned)) return null;
  // On phones a redesigned screen without room for the menu covers it; older pages are listed here.
  return ['/payments', '/request', '/login', '/oauth'].some(path => pathname.startsWith(path)) ? null : <MobileBottomNav />;
};

/** The person's own country sets the scenery and how amounts are written. */
const CountrySync = ({ children }: { children: React.ReactNode }) => {
  const { user } = useAuth();
  const country: unknown = user?.user_metadata?.country;
  setMoneyLocale(landOf(country).locale);
  useLayoutEffect(() => setMe(user?.id ?? null, country), [user?.id, country]);
  return <>{children}</>;
};

const AppContent = () => {
  const isMobile = useIsMobile();
  
  useEffect(() => {
    // Initialize auth service
    authService.initialize();
    
    // Initialize error tracking and performance monitoring
    if (ENV.FEATURES.ENABLE_ERROR_REPORTING) {
      errorTracker.captureUserAction('app_initialized', {
        version: ENV.APP_VERSION,
        environment: ENV.isDevelopment ? 'development' : 'production'
      });
    }

    if (ENV.FEATURES.ENABLE_PERFORMANCE_MONITORING) {
      performanceMonitor.recordMetric('app_startup', performance.now(), {
        version: ENV.APP_VERSION,
        userAgent: navigator.userAgent
      });
    }
  }, []);

  return (
    <GlobalErrorBoundary>
      <LoadingProvider>
        <QueryClientProvider client={queryClient}>
          <AuthProvider>
            <TooltipProvider>
              <Toaster position="top-center" />
              <ConnectionStatus />
              <CountrySync>
              <BrowserRouter basename={appBasePath().slice(0, -1) || "/"}>
                <Routes>
                  <Route path="/" element={
                    <AuthGuard requireAuth={false}>
                      <Welcome />
                    </AuthGuard>
                  } />
                  <Route path="/welcome" element={
                    <AuthGuard requireAuth={false}>
                      <Welcome />
                    </AuthGuard>
                  } />
                  <Route path="/splash" element={<Navigate to="/welcome" replace />} />
                  <Route path="/reset-password" element={<ResetPassword />} />
                  <Route path="/forgot-password" element={<ForgotPassword />} />
                  <Route path="/login" element={
                    <AuthGuard requireAuth={false}>
                      <Login />
                    </AuthGuard>
                  } />
                  <Route path="/signup" element={
                    <AuthGuard requireAuth={false}>
                      <Signup />
                    </AuthGuard>
                  } />
                  <Route path="/dashboard" element={
                    <AuthGuard requireAuth={true}>
                      <Dashboard />
                    </AuthGuard>
                  } />
                  <Route path="/wallet" element={<AuthGuard requireAuth={true}><Wallet /></AuthGuard>} />
                  <Route path="/cards" element={<AuthGuard requireAuth={true}><Wallet /></AuthGuard>} />
                  <Route path="/profile" element={<AuthGuard requireAuth={true}><Settings /></AuthGuard>} />
                  <Route path="/profile/details" element={<AuthGuard requireAuth={true}><Profile /></AuthGuard>} />
                  <Route path="/profile/country" element={<AuthGuard requireAuth={true}><Profile section="country" /></AuthGuard>} />
                  <Route path="/profile/safety" element={<AuthGuard requireAuth={true}><SignInSafety /></AuthGuard>} />
                  <Route path="/profile/notifications" element={<AuthGuard requireAuth={true}><Notifications /></AuthGuard>} />
                  <Route path="/send-money" element={
                    <AuthGuard requireAuth={true}>
                      <SendMoney />
                    </AuthGuard>
                  } />
                  <Route path="/history" element={
                    <AuthGuard requireAuth={true}>
                      <History />
                    </AuthGuard>
                  } />
                  <Route path="/history/:id" element={
                    <AuthGuard requireAuth={true}>
                      <Receipt />
                    </AuthGuard>
                  } />
                  <Route path="/receive-money" element={
                    <AuthGuard requireAuth={true}>
                      <ReceiveMoney />
                    </AuthGuard>
                  } />
                  <Route path="/payments" element={
                    <AuthGuard requireAuth={true}>
                      <ModernPayments />
                    </AuthGuard>
                  } />
                  <Route path="/payment-methods" element={
                    <AuthGuard requireAuth={true}>
                      <Payments />
                    </AuthGuard>
                  } />
                  <Route path="/request" element={
                    <AuthGuard requireAuth={true}>
                      <RequestMoney />
                    </AuthGuard>
                  } />
                  <Route path="/add-funds" element={
                    <AuthGuard requireAuth={true}>
                      <AddFunds />
                    </AuthGuard>
                  } />
                  <Route path="/contacts" element={
                    <AuthGuard requireAuth={true}>
                      <Contacts />
                    </AuthGuard>
                  } />
                  <Route path="/settings" element={<Navigate to="/profile" replace />} />
                  <Route path="/help" element={
                    <AuthGuard requireAuth={true}>
                      <Help />
                    </AuthGuard>
                  } />
                  <Route path="/setup-2fa" element={
                    <AuthGuard requireAuth={true}>
                      <Setup2FA />
                    </AuthGuard>
                  } />
                  <Route path="/biometric-setup" element={
                    <AuthGuard requireAuth={true}>
                      <BiometricAuthSetup />
                    </AuthGuard>
                  } />
                  <Route path="/kyc" element={
                    <AuthGuard requireAuth={true}>
                      <KYC />
                    </AuthGuard>
                  } />
                  <Route path="/analytics" element={
                    <AuthGuard requireAuth={true}>
                      <Analytics />
                    </AuthGuard>
                  } />
                  {ENV.isDevelopment && (
                    <Route path="/system-health" element={
                      <AuthGuard requireAuth={true}>
                        <SystemHealth />
                      </AuthGuard>
                    } />
                  )}
                  {ENV.isDevelopment && (
                    <Route path="/test-dashboard" element={
                      <AuthGuard requireAuth={true}>
                        <TestDashboard />
                      </AuthGuard>
                    } />
                  )}
                  {ENV.isDevelopment && (
                    <Route path="/multi-user-testing" element={
                      <AuthGuard requireAuth={true}>
                        <MultiUserTesting />
                      </AuthGuard>
                    } />
                  )}
                  <Route path="/autopay" element={
                    <AuthGuard requireAuth={true}>
                      <AutoPay />
                    </AuthGuard>
                  } />
                  <Route path="/oauth/consent" element={<OAuthConsent />} />
                  <Route path="*" element={<NotFound />} />
                </Routes>
                <InstallPrompt />
                <UpdatePrompt />
                <RouteAwareMobileNav isMobile={isMobile} />
                {ENV.FEATURES.ENABLE_DEBUG_PANEL && (
                  <>
                    {import.meta.env.DEV && <PerformanceInfo />}
                    {import.meta.env.DEV && <DeviceInfoPanel />}
                    <ProductionDebugPanel />
                  </>
                )}
              </BrowserRouter>
              </CountrySync>
            </TooltipProvider>
          </AuthProvider>
        </QueryClientProvider>
      </LoadingProvider>
    </GlobalErrorBoundary>
  );
};

const App = () => <AppContent />;

export default App;
