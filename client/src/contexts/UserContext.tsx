import { createContext, useContext, useState, useEffect, ReactNode, useRef } from 'react';
import type { UserWithInterests } from '@shared/schema';
import { queryClient } from '@/lib/queryClient';
import { disableWebPush } from "@/lib/webPush";
import { checkCurrentSession } from '@/lib/currentSession';

interface UserContextType {
  user: UserWithInterests | null;
  sessionToken: string | null;
  csrfToken: string | null;
  authReady: boolean;
  underReview: boolean;
  banned: boolean;
  setUser: (user: UserWithInterests | null) => void;
  setSessionToken: (token: string | null) => void;
  setCsrfToken: (token: string | null) => void;
  logout: () => void;
  refreshCsrfToken: () => Promise<void>;
  isAuthenticated: boolean;
}

const UserContext = createContext<UserContextType | undefined>(undefined);

export function UserProvider({ children }: { children: ReactNode }) {
  // Synchronously initialize from localStorage to avoid 401 errors on page reload
  const [user, setUser] = useState<UserWithInterests | null>(() => {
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

  // Session token no longer needed - WebSocket authentication now uses cookies too
  // Kept for backward compatibility with old sessions during migration
  const [sessionToken, setSessionToken] = useState<string | null>(null);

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

  const csrfRefreshIntervalRef = useRef<NodeJS.Timeout | null>(null);
  const csrfRetryTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const csrfLongRetryIntervalRef = useRef<NodeJS.Timeout | null>(null);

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
  }, [authReady, user, restricted]);

  // Refresh CSRF token function
  const refreshCsrfToken = async () => {
    if (!user && !restricted) return;

    try {
      const response = await fetch('/api/csrf-token', {
        credentials: 'include'
      });

      if (response.ok) {
        const data = await response.json();
        setCsrfToken(data.csrfToken);
        console.log('CSRF token refreshed');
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

  const logout = async () => {
    // Clear all timers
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
      // CRITICAL: Clear ALL cached data (conversations, messages, posts, etc.)
      // This prevents the next user from seeing the previous user's data
      queryClient.clear();
      
      // Clear client-side state regardless of API success
      setUnderReview(false);
      setBanned(false);
      setUser(null);
      setSessionToken(null);
      setCsrfToken(null);
      localStorage.removeItem('user');
      window.location.hash = '';
    }
  };

  const value = {
    user,
    sessionToken, // Backward compatibility only - WebSocket now uses cookies
    csrfToken,
    authReady,
    underReview, banned,
    setUser,
    setSessionToken,
    setCsrfToken,
    logout,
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
