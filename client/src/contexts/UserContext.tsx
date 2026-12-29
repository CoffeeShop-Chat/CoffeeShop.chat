import { createContext, useContext, useState, useEffect, ReactNode, useRef } from 'react';
import { flushSync } from 'react-dom';
import type { UserWithInterests } from '@shared/schema';
import { trackUserCreated, setUserProperties, analyticsUserProperties } from '@/lib/analytics';
import { queryClient } from '@/lib/queryClient';
import { disableWebPush } from "@/lib/webPush";
import { checkCurrentSession } from '@/lib/currentSession';

type LocationStatus = "ready" | "pending" | { error: string };
const confirmKey = "confirm-post-location";
// Written when a session ends in this tab. Other tabs of the same browser hear
// the change (the "storage" event reaches every tab but the one that wrote).
const SESSION_ENDED_KEY = "session-ended";

interface UserContextType {
  user: UserWithInterests | null;
  locationStatus: LocationStatus;
  setLocationStatus: (status: LocationStatus) => void;
  csrfToken: string | null;
  authReady: boolean;
  underReview: boolean;
  banned: boolean;
  setUser: (user: UserWithInterests | null) => void;
  setCsrfToken: (token: string | null) => void;
  logout: () => Promise<void>;
  /** Forgets the session in this tab without asking the server: for use once the server has already ended it. */
  forgetSession: () => void;
  refreshCsrfToken: () => Promise<string | undefined>;
  isAuthenticated: boolean;
}

const UserContext = createContext<UserContextType | undefined>(undefined);

export function UserProvider({ children }: { children: ReactNode }) {
  // Synchronously initialize from localStorage to avoid 401 errors on page reload
  const [user, setUser] = useState<UserWithInterests | null>(() => {
    localStorage.removeItem('sessionToken'); // Migrate older browser sessions
    const savedUser = localStorage.getItem('user');
    if (savedUser) {
      try {
        return JSON.parse(savedUser);
      } catch (error) {
        console.error('Failed to parse saved user:', error);
        localStorage.removeItem('user');
        return null;
      }
    }
    return null;
  });

  // Shared across Profile and Feed, which unmount on tab changes. Keep only
  // the need to confirm (no location or draft) across a reload of this tab.
  const [locationStatus, updateLocationStatus] = useState<LocationStatus>(() =>
    user && sessionStorage.getItem(confirmKey) === user.id
      ? { error: "Check your posting location before continuing." } : "ready");
  const setLocationStatus = (status: LocationStatus) => {
    updateLocationStatus(status);
    if (status === "ready") sessionStorage.removeItem(confirmKey);
    else if (user) sessionStorage.setItem(confirmKey, user.id);
  };

  const [csrfToken, setCsrfToken] = useState<string | null>(null);

  // Track whether we've validated the session on mount
  const [underReview, setUnderReview] = useState(false);
  const [banned,setBanned] = useState(false);
  const restricted = underReview || banned;
  useEffect(()=>{
    const block=()=>{ setBanned(true); setUser(null); };
    window.addEventListener("account-banned",block);
    return ()=>window.removeEventListener("account-banned",block);
  },[]);
  useEffect(() => {
    const pause = () => setUnderReview(true);
    window.addEventListener("account-safety-review", pause);
    return () => window.removeEventListener("account-safety-review", pause);
  }, []);
  const [authReady, setAuthReady] = useState(false);

  const hasTrackedUser = useRef(false);
  const csrfRefreshIntervalRef = useRef<NodeJS.Timeout | null>(null);
  const csrfRetryTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const csrfLongRetryIntervalRef = useRef<NodeJS.Timeout | null>(null);
  // Whether this tab holds a session the server could still end: a loaded user,
  // or an account under review or banned (a cookie without a profile).
  const hasSessionRef = useRef(false);
  const signOutRef = useRef<Promise<void> | null>(null);
  const forgetSessionRef = useRef<(fromAnotherTab?: boolean) => void>(() => undefined);
  // Another tab signed out or deleted the account. Without this, the tab found
  // out from its next request: a 401, then one more sign-out request.
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key !== SESSION_ENDED_KEY || event.newValue === null) return;
      if (!hasSessionRef.current) return;
      forgetSessionRef.current(true);
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);
  useEffect(() => {
    hasSessionRef.current = !!user || restricted;
  }, [user, restricted]);

  // Always validate the cookie on mount. Password and magic-link sign-in can
  // establish a session on a device that has no cached user in localStorage.
  useEffect(() => {
    const validateSession = async () => {
      const result = await checkCurrentSession();

      if (result.status === 'authenticated') {
        setUser(result.user);
      } else if (result.status === 'banned') {
        setUser(null);
        setBanned(true);
      } else if (result.status === 'underReview') {
        setUnderReview(true);
      } else if (result.status === 'unauthenticated') {
        // The cookie is absent or expired, so any cached user is stale.
        setUser(null);
        localStorage.removeItem('user');
      }

      // Retain cached users on transient errors, but always finish initialization.
      setAuthReady(true);
    };

    validateSession();
  }, []); // Only run on mount

  // Save user data to localStorage (but NOT sessionToken - it's in httpOnly cookie)
  useEffect(() => {
    if (user) {
      localStorage.setItem('user', JSON.stringify(user));
    } else {
      localStorage.removeItem('user');
    }
  }, [user]);

  // Track user creation and properties in GA4
  useEffect(() => {
    if (user && !hasTrackedUser.current) {
      hasTrackedUser.current = true;

      // Track user creation event
      trackUserCreated(user.id.toString(), analyticsUserProperties(user));
    } else if (user) {
      // Update user properties if user data changes
      setUserProperties(analyticsUserProperties(user));
    }
  }, [user]);

  // Fetch CSRF token when user logs in with retry logic
  useEffect(() => {
    // Clear any pending retries when user changes
    if (csrfRetryTimeoutRef.current) {
      clearTimeout(csrfRetryTimeoutRef.current);
      csrfRetryTimeoutRef.current = null;
    }
    if (csrfLongRetryIntervalRef.current) {
      clearInterval(csrfLongRetryIntervalRef.current);
      csrfLongRetryIntervalRef.current = null;
    }

    // A returning user under review has a cookie but no loaded profile.
    if (!authReady || (!user && !restricted)) {
      if (!user) {
        setCsrfToken(null);
      }
      return;
    }

    const fetchCsrfToken = async (retryCount = 0, isLongRetry = false) => {
      const maxQuickRetries = 3;
      const baseDelay = 1000;

      try {
        const response = await fetch('/api/csrf-token', {
          credentials: 'include'
        });

        if (response.ok) {
          const data = await response.json();
          if (user && data.userId !== user.id) return;
          setCsrfToken(data.csrfToken);
          console.log('CSRF token fetched successfully');
          
          // Clear long retry interval if it was running
          if (csrfLongRetryIntervalRef.current) {
            clearInterval(csrfLongRetryIntervalRef.current);
            csrfLongRetryIntervalRef.current = null;
          }
        } else if (response.status === 401) {
          console.error('Session expired or invalid - logging out');
          logout();
        } else if (!isLongRetry && retryCount < maxQuickRetries) {
          const delay = baseDelay * Math.pow(2, retryCount);
          console.warn(`Failed to fetch CSRF token (attempt ${retryCount + 1}/${maxQuickRetries}), retrying in ${delay}ms...`);
          csrfRetryTimeoutRef.current = setTimeout(() => fetchCsrfToken(retryCount + 1, false), delay);
        } else if (!isLongRetry) {
          console.warn('Initial retries failed, will keep trying every 30 seconds...');
          setCsrfToken(null);
          // Start long retry interval
          csrfLongRetryIntervalRef.current = setInterval(() => fetchCsrfToken(0, true), 30000);
        }
      } catch (error) {
        console.error('Network error fetching CSRF token:', error);
        if (!isLongRetry && retryCount < maxQuickRetries) {
          const delay = baseDelay * Math.pow(2, retryCount);
          console.warn(`Network issue, retrying in ${delay}ms...`);
          csrfRetryTimeoutRef.current = setTimeout(() => fetchCsrfToken(retryCount + 1, false), delay);
        } else if (!isLongRetry) {
          console.warn('Network issues persist, will keep trying every 30 seconds...');
          setCsrfToken(null);
          // Start long retry interval
          csrfLongRetryIntervalRef.current = setInterval(() => fetchCsrfToken(0, true), 30000);
        }
      }
    };

    fetchCsrfToken();

    return () => {
      if (csrfRetryTimeoutRef.current) {
        clearTimeout(csrfRetryTimeoutRef.current);
        csrfRetryTimeoutRef.current = null;
      }
      if (csrfLongRetryIntervalRef.current) {
        clearInterval(csrfLongRetryIntervalRef.current);
        csrfLongRetryIntervalRef.current = null;
      }
    };
  }, [authReady, user?.id, restricted]);

  // Refresh CSRF token function
  const refreshCsrfToken = async () => {
    if (!user && !restricted) return;

    try {
      const response = await fetch('/api/csrf-token', {
        credentials: 'include'
      });

      if (response.ok) {
        const data = await response.json();
        if (user && data.userId !== user.id) return;
        setCsrfToken(data.csrfToken);
        return data.csrfToken as string;
      } else if (response.status === 401) {
        console.error('Session expired - logging out');
        logout();
      }
    } catch (error) {
      console.error('Error refreshing CSRF token:', error);
    }
  };

  // Auto-refresh CSRF token every 30 minutes to prevent expiration
  useEffect(() => {
    if ((user || restricted) && csrfToken) {
      const refreshInterval = 30 * 60 * 1000; // 30 minutes
      csrfRefreshIntervalRef.current = setInterval(refreshCsrfToken, refreshInterval);
      
      return () => {
        if (csrfRefreshIntervalRef.current) {
          clearInterval(csrfRefreshIntervalRef.current);
        }
      };
    }
  }, [user, csrfToken, restricted]);

  const stopCsrfTimers = () => {
    if (csrfRefreshIntervalRef.current) {
      clearInterval(csrfRefreshIntervalRef.current);
      csrfRefreshIntervalRef.current = null;
    }
    if (csrfRetryTimeoutRef.current) {
      clearTimeout(csrfRetryTimeoutRef.current);
      csrfRetryTimeoutRef.current = null;
    }
    if (csrfLongRetryIntervalRef.current) {
      clearInterval(csrfLongRetryIntervalRef.current);
      csrfLongRetryIntervalRef.current = null;
    }
  };

  // Forgets the session in this tab. Sends nothing, and is safe to call twice.
  // Call it directly only when the server has already ended the session (a
  // confirmed account deletion); everything else goes through logout().
  // `fromAnotherTab` is set only by the listener below.
  const forgetSession = (fromAnotherTab = false) => {
    hasSessionRef.current = false;
    stopCsrfTimers();

    // Take the signed-in screens down before anything else. React handles the
    // address change below at once, ahead of an ordinary state change; left to
    // its usual timing, those screens drew once more and asked for the feed,
    // the unread count and the duel count with a session that no longer exists.
    flushSync(() => {
      setUnderReview(false);
      setBanned(false);
      setUser(null);
      setLocationStatus("ready");
      setCsrfToken(null);
    });

    // CRITICAL: Clear ALL cached data (conversations, messages, posts, etc.)
    // This prevents the next user from seeing the previous user's data. After
    // the screens are gone, so that none of them fetches into the empty cache.
    queryClient.clear();

    localStorage.removeItem('sessionToken');
    localStorage.removeItem('user');
    window.location.hash = '';

    // Tell this browser's other tabs: they share the cookie, so their session
    // is over as well. A tab that only followed another does not pass it on.
    if (!fromAnotherTab) {
      try {
        localStorage.setItem(SESSION_ENDED_KEY, String(Date.now()));
      } catch {
        // Storage can be full or blocked; the other tabs then find out from their next request.
      }
    }
  };
  forgetSessionRef.current = forgetSession;

  const logout = (): Promise<void> => {
    // A request that was already on its way can come back 401 after the session
    // ended (sign-out or account deletion). There is nothing left to sign out of.
    if (!hasSessionRef.current) return Promise.resolve();
    // Several 401s arrive together: one sign-out request serves them all.
    if (signOutRef.current) return signOutRef.current;

    signOutRef.current = (async () => {
      stopCsrfTimers();

      // Deactivate the web push token while the session + CSRF are still valid.
      await disableWebPush();

      try {
        // Call backend to clear httpOnly cookie and delete session
        await fetch('/api/logout', {
          method: 'POST',
          credentials: 'include'
        });
      } catch (error) {
        console.error('Logout error:', error);
      } finally {
        // Clear client-side state regardless of API success
        forgetSession();
        signOutRef.current = null;
      }
    })();
    return signOutRef.current;
  };

  const value = {
    user,
    locationStatus, setLocationStatus,
    csrfToken,
    authReady,
    underReview, banned,
    setUser,
    setCsrfToken,
    logout,
    forgetSession: () => forgetSession(),
    refreshCsrfToken,
    isAuthenticated: !!user // Cookie-based auth for both HTTP and WebSocket
  };

  return (
    <UserContext.Provider value={value}>
      {children}
    </UserContext.Provider>
  );
}

export function useUser() {
  const context = useContext(UserContext);
  if (context === undefined) {
    throw new Error('useUser must be used within a UserProvider');
  }
  return context;
}
