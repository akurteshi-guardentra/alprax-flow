import { appBasePath } from '@/lib/app-base';
import ResetPassword from './pages/ResetPassword';

import { Loader2 } from "lucide-react";
import React, { lazy, Suspense, useEffect, useLayoutEffect } from "react";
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
import { InstallPrompt } from "@/components/ui/InstallPrompt";
import { UpdatePrompt } from "@/components/ui/UpdatePrompt";
import "@/utils/error-tracking";
import { performanceMonitor } from "@/utils/performance";
import { ENV } from "@/config/environment";
import { useIsMobile } from "@/hooks/use-mobile";
import Welcome from "./pages/Welcome";
import { Dashboard, ForgotPassword, History, loadMainPages, Login, page, Receipt, ReceiveMoney, SendMoney, Settings, Signup } from "./app-pages";
import { AppLock } from "@/components/app/AppLock";
import { IdCheckReturn } from "@/components/app/IdCheckReturn";
import { setMe } from "@/components/app/scenery/looks";
import { eurosEnabled } from "@/services/stellar/euro-config";
import { realMoneyKey } from "@/services/real-money/config";
import { assistantsSite } from "@/lib/assistants";
import { landOf } from "@/lib/land";
import { setMoneyLocale } from "@/lib/transfer-display";
import { t, useLanguage } from "@/lib/language";

const Username = page(() => import("./pages/Username"));
const Profile = page(() => import("./pages/Profile"));
const AddFunds = page(() => import("./pages/AddFunds"));
const Bills = page(() => import("./pages/Bills"));
const PayBill = page(() => import("./pages/PayBill"));
const BillReceipt = page(() => import("./pages/BillReceipt"));
const Contacts = page(() => import("./pages/Contacts"));
const SignInSafety = page(() => import("./pages/SignInSafety"));
const Notifications = page(() => import("./pages/Notifications"));
const Help = page(() => import("./pages/Help"));
const WriteToUs = page(() => import("./pages/WriteToUs"));
const Privacy = page(() => import("./pages/Privacy"));
const DeleteAccount = page(() => import("./pages/DeleteAccount"));
const YourData = page(() => import("./pages/YourData"));
const Setup2FA = page(() => import("./pages/Setup2FA"));
const KYC = page(() => import("./pages/KYC"));
const RealMoney = page(() => import("./pages/RealMoney"));
const PaymentReview = page(() => import("./pages/PaymentReview"));
const SystemHealth = page(() => import("./pages/SystemHealth"));
const TestDashboard = page(() => import("./pages/TestDashboard"));
const MultiUserTesting = page(() => import("./pages/MultiUserTesting"));
const NotFound = page(() => import("./pages/NotFound"));
const Assistants = page(() => import("./pages/Assistants"));
const OAuthConsent = page(() => import("./pages/OAuthConsent"));
const PerformanceInfo = lazy(() => import("@/components/ui/performance-info").then(file => ({ default: file.PerformanceInfo })));
const DeviceInfoPanel = lazy(() => import("@/components/mobile/DeviceInfoPanel").then(file => ({ default: file.DeviceInfoPanel })));
const ProductionDebugPanel = lazy(() => import("@/components/debug/ProductionDebugPanel").then(file => ({ default: file.ProductionDebugPanel })));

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

/** Older pages, and the screens that do their job now. */
const MOVED: Record<string, string> = {
  '/payments': '/send-money', '/payment-methods': '/add-funds', '/request': '/receive-money', '/biometric-setup': '/profile/safety', '/analytics': '/history', '/autopay': '/send-money', '/cards': '/add-funds', '/wallet': '/dashboard',
};

/** Pages in the new look, which carry the menu on computers as well. */
const REDESIGNED = ['/dashboard', '/send-money', '/receive-money', '/history', '/profile', '/help', '/contacts', '/kyc', '/review-payments', '/real-money', '/add-funds', '/setup-2fa', '/bills', '/privacy', '/delete-account'];

const RouteAwareMobileNav: React.FC<{ isMobile: boolean }> = ({ isMobile }) => {
  const { pathname } = useLocation();
  const { user } = useAuth();
  const redesigned = REDESIGNED.some(path => pathname === path || pathname.startsWith(`${path}/`));
  if (!user || (!isMobile && !redesigned)) return null;
  // On phones a redesigned screen without room for the menu covers it; older pages are listed here.
  return ['/login', '/oauth'].some(path => pathname.startsWith(path)) ? null : <MobileBottomNav />;
};

/** The same quiet screen as while the sign-in is checked, so the two don't flicker. */
const PageLoading = () => (
  <div className="flex min-h-dvh items-center justify-center bg-app-card text-app-ink">
    <p role="status" className="flex items-center gap-3 font-semibold"><Loader2 aria-hidden className="h-6 w-6 animate-spin" />{t('Loading…')}</p>
  </div>
);

/** The person's own country sets the scenery and how amounts are written. */
const CountrySync = ({ children }: { children: React.ReactNode }) => {
  const { user, loading } = useAuth();
  const country: unknown = user?.user_metadata?.country;
  setMoneyLocale(landOf(country).locale);
  useLayoutEffect(() => setMe(user?.id ?? null, country), [user?.id, country]);
  useEffect(() => loading ? undefined : loadMainPages(!!user?.id), [loading, user?.id]);
  return <>{children}</>;
};

const AppContent = () => {
  const isMobile = useIsMobile();
  useLanguage(); // Every screen is drawn again in a newly chosen language, and keeps what was typed.

  useEffect(() => {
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
              <AppLock>
              <BrowserRouter basename={appBasePath().slice(0, -1) || "/"}>
                <Suspense fallback={<PageLoading />}>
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
                  <Route path="/profile" element={<AuthGuard requireAuth={true}><Settings /></AuthGuard>} />
                  <Route path="/profile/username" element={<AuthGuard requireAuth={true}><Username /></AuthGuard>} />
                  <Route path="/profile/details" element={<AuthGuard requireAuth={true}><Profile /></AuthGuard>} />
                  <Route path="/profile/country" element={<AuthGuard requireAuth={true}><Profile section="country" /></AuthGuard>} />
                  <Route path="/profile/safety" element={<AuthGuard requireAuth={true}><SignInSafety /></AuthGuard>} />
                  <Route path="/profile/data" element={<AuthGuard requireAuth={true}><YourData /></AuthGuard>} />
                  <Route path="/profile/notifications" element={<AuthGuard requireAuth={true}><Notifications /></AuthGuard>} />
                  <Route path="/review-payments" element={<AuthGuard requireAuth={true}><PaymentReview /></AuthGuard>} />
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
                  {eurosEnabled && <>
                    <Route path="/bills" element={<AuthGuard requireAuth={true}><Bills /></AuthGuard>} />
                    <Route path="/bills/pay/:company" element={<AuthGuard requireAuth={true}><PayBill /></AuthGuard>} />
                    <Route path="/bills/:id" element={<AuthGuard requireAuth={true}><BillReceipt /></AuthGuard>} />
                  </>}
                  {realMoneyKey && <Route path="/real-money" element={<AuthGuard requireAuth={true}><RealMoney /></AuthGuard>} />}
                  <Route path="/settings" element={<Navigate to="/profile" replace />} />
                  <Route path="/privacy" element={<Privacy />} />
                  <Route path="/delete-account" element={<DeleteAccount />} />
                  <Route path="/help" element={<Help />} />
                  <Route path="/help/write" element={<AuthGuard requireAuth={true}><WriteToUs /></AuthGuard>} />
                  <Route path="/setup-2fa" element={
                    <AuthGuard requireAuth={true}>
                      <Setup2FA />
                    </AuthGuard>
                  } />
                  <Route path="/kyc" element={
                    <IdCheckReturn>
                      <AuthGuard requireAuth={true}>
                        <KYC />
                      </AuthGuard>
                    </IdCheckReturn>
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
                  {Object.entries(MOVED).map(([from, to]) => <Route key={from} path={from} element={<Navigate to={to} replace />} />)}
                  {assistantsSite && <>
                    <Route path="/oauth/consent" element={<AuthGuard requireAuth={true}><OAuthConsent /></AuthGuard>} />
                    <Route path="/profile/assistants" element={<AuthGuard requireAuth={true}><Assistants /></AuthGuard>} />
                  </>}
                  <Route path="*" element={<NotFound />} />
                </Routes>
                </Suspense>
                <UpdatePrompt />
                <RouteAwareMobileNav isMobile={isMobile} />
                <InstallPrompt />
                {ENV.FEATURES.ENABLE_DEBUG_PANEL && (
                  <Suspense fallback={null}>
                    {import.meta.env.DEV && <PerformanceInfo />}
                    {import.meta.env.DEV && <DeviceInfoPanel />}
                    <ProductionDebugPanel />
                  </Suspense>
                )}
              </BrowserRouter>
              </AppLock>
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
