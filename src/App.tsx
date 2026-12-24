import { appBasePath } from '@/lib/app-base';
import ResetPassword from './pages/ResetPassword';

import React, { useEffect } from "react";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Routes, Route, useLocation } from "react-router-dom";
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
import Splash from "./pages/Splash";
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

const RouteAwareMobileNav: React.FC<{ isMobile: boolean }> = ({ isMobile }) => {
  const location = useLocation();
  const { user } = useAuth();
  // The redesigned tabs rely on this bar at every screen size.
  const redesigned = ['/dashboard', '/history'].includes(location.pathname);
  if (!user || (!isMobile && !redesigned)) return null;
  const hideOn = ['/payments', '/send-money', '/receive-money', '/history/', '/request', '/add-funds'];
  const shouldHide = hideOn.some((p) => location.pathname.startsWith(p));
  return shouldHide ? null : <MobileBottomNav />;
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
                  <Route path="/splash" element={
                    <AuthGuard requireAuth={false}>
                      <Splash />
                    </AuthGuard>
                  } />
                  <Route path="/reset-password" element={<ResetPassword />} />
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
                  <Route path="/profile" element={
                    <AuthGuard requireAuth={true}>
                      <Profile />
                    </AuthGuard>
                  } />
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
                  <Route path="/settings" element={
                    <AuthGuard requireAuth={true}>
                      <Settings />
                    </AuthGuard>
                  } />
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
            </TooltipProvider>
          </AuthProvider>
        </QueryClientProvider>
      </LoadingProvider>
    </GlobalErrorBoundary>
  );
};

const App = () => <AppContent />;

export default App;
