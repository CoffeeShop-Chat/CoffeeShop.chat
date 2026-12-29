import { BanAppeal } from "./components/BanAppeal";
import { Switch, Route, useLocation } from "wouter";
import { Suspense, useEffect } from "react";
import { queryClient, setCsrfTokenGetter, setSessionExpiredHandler, setCsrfTokenRefresher } from "./lib/queryClient";
import { QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { UserProvider, useUser } from "@/contexts/UserContext";
import { WebSocketProvider } from "@/contexts/WebSocketContext";
import { ThemeProvider } from "@/contexts/ThemeContext";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { OfflineBanner } from "@/components/OfflineBanner";
import { AnalyticsConsentBanner } from "@/components/AnalyticsConsent";
import { trackPageView } from "@/lib/analytics";
import { useAnalyticsConsent } from "@/lib/analyticsConsent";
import { enableWebPush } from "@/lib/webPush";
import { getNotificationSettings } from "@/lib/notificationSound";
import { BrandedLoader } from "@/components/ui/BrandedLoader";
import { lazyWithReload } from "@/lib/lazyWithReload";
import Home from "@/pages/home";
import About from "@/pages/about";
import VerifyEmail from "@/pages/verifyEmail";
import MagicLink from "@/pages/magicLink";
import PasswordReset from "@/pages/passwordReset";
import Friends from "@/pages/friends";
import IgnoredPeople from "@/pages/ignored";
import NotFound from "@/pages/not-found";
import { AgeVerification } from "./components/AgeVerification";
import { adminPanelBase } from "@/lib/adminPanelPath";
import { isPolicyPage } from "@/lib/policyPages";

// Loaded when the page is opened, not with the first script every visitor
// downloads. The admin panel was a third of that script and is used by a
// handful of people; the policy pages bring the Markdown library, which
// nothing else on the way in needs. Always through lazyWithReload: a tab from
// before a deploy asks for a file the new build has replaced, and reloads once.
const Terms = lazyWithReload(() => import("@/pages/terms"));
const Privacy = lazyWithReload(() => import("@/pages/privacy"));
const ChildSafety = lazyWithReload(() => import("@/pages/child-safety"));
const LegalArchive = lazyWithReload(() => import("@/pages/legal-archive"));
const DeleteAccount = lazyWithReload(() => import("@/pages/delete-account"));
const AdminPanel = lazyWithReload(() => import("@/pages/admin"));
const AdminLogin = lazyWithReload(() => import("@/pages/adminLogin"));
const AdminPasswordResetRequest = lazyWithReload(() => import("@/pages/adminPasswordResetRequest"));
const AdminPasswordResetForm = lazyWithReload(() => import("@/pages/adminPasswordResetForm"));

// Duels now lives as a tab inside the app (Home #duels). Redirect any direct
// /duels URL onto the tab so there's a single Duels surface (with the tab bar).
function DuelsRedirect() {
  useEffect(() => { window.location.replace('/#duels'); }, []);
  return null;
}

// Component to setup CSRF token getter and session expiration handler
function CsrfTokenSetup({ children }: { children: React.ReactNode }) {
  const { csrfToken, logout, refreshCsrfToken, isAuthenticated } = useUser();

  useEffect(() => {
    // Provide CSRF token getter to the API client
    setCsrfTokenGetter(() => csrfToken);
    
    // Setup session expiration handler
    setSessionExpiredHandler(() => {
      console.warn('Session expired detected, logging out...');
      logout();
    });
    
    // Setup CSRF token refresher
    setCsrfTokenRefresher(refreshCsrfToken);
  }, [csrfToken, logout, refreshCsrfToken]);

  // When signed in and previously opted in, refresh/re-register the web push token
  // (idempotent server-side; catches a rotated FCM token). No-op if web push is off.
  useEffect(() => {
    if (
      isAuthenticated &&
      getNotificationSettings().pushEnabled &&
      typeof Notification !== "undefined" &&
      Notification.permission === "granted"
    ) {
      void enableWebPush();
    }
  }, [isAuthenticated]);

  return <>{children}</>;
}

function Router() {
  const [location] = useLocation();
  // Set only on the page the server serves at the admin panel's address; null
  // everywhere else, where the admin routes below do not exist.
  const adminBase = adminPanelBase();
  const { underReview, banned, logout } = useUser();

  const { choice } = useAnalyticsConsent();

  // Track page views on route changes, and the current page once analytics is allowed
  useEffect(() => {
    trackPageView(location);
  }, [location, choice]);

  if ((underReview || banned) && !adminBase && !isPolicyPage(location)) {
    return <main className="mx-auto flex min-h-screen max-w-lg flex-col justify-center gap-5 px-6">
      {banned ? <BanAppeal /> : <>
      <h1 className="font-display text-3xl">Account under review</h1>
      <p>Access is paused while a moderator reviews a safety concern. No permanent decision has been made.</p>
      <AgeVerification />
      <p>If you think this was a mistake, contact <a className="underline" href="mailto:safety@coffeeshop.chat">safety@coffeeshop.chat</a>.</p>
      </>}
      <div className="flex gap-4">
        <button className="rounded-lg bg-primary px-4 py-2 text-primary-foreground" onClick={() => window.location.reload()}>Check status</button>
        <button className="underline" onClick={() => {
          if (window.confirm("Signing out may permanently lose access to an unlinked account. Sign out?")) logout();
        }}>Sign out</button>
      </div>
      <a href="/privacy" className="underline">Privacy and data requests</a>
    </main>;
  }

  return (
    <Suspense fallback={<BrandedLoader />}>
    <Switch>
      <Route path="/" component={Home} />
      <Route path="/terms" component={Terms} />
      <Route path="/privacy" component={Privacy} />
      <Route path="/child-safety" component={ChildSafety} />
      <Route path="/delete-account" component={DeleteAccount} />
      <Route path="/about" component={About} />
      <Route path="/legal/archive" component={LegalArchive} />
      <Route path="/legal/archive/:name" component={LegalArchive} />
      <Route path="/verify-email/:token" component={VerifyEmail} />
      <Route path="/magic-link/:token" component={MagicLink} />
      <Route path="/password-reset/:token" component={PasswordReset} />
      {adminBase && <Route path={`${adminBase}/login`} component={AdminLogin} />}
      {adminBase && <Route path={`${adminBase}/reset-password/:token`} component={AdminPasswordResetForm} />}
      {adminBase && <Route path={`${adminBase}/reset-password`} component={AdminPasswordResetRequest} />}
      {adminBase && <Route path={adminBase} component={AdminPanel} />}
      <Route path="/duels" component={DuelsRedirect} />
      <Route path="/friends" component={Friends} />
      <Route path="/ignored" component={IgnoredPeople} />
      <Route component={NotFound} />
    </Switch>
    </Suspense>
  );
}

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <ErrorBoundary>
          <TooltipProvider>
            <UserProvider>
              <CsrfTokenSetup>
                <WebSocketProvider>
                  <OfflineBanner />
                  <Toaster />
                  <Router />
                  <AnalyticsConsentBanner />
                </WebSocketProvider>
              </CsrfTokenSetup>
            </UserProvider>
          </TooltipProvider>
        </ErrorBoundary>
      </ThemeProvider>
    </QueryClientProvider>
  );
}

export default App;
