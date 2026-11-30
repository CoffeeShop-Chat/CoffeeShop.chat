import { QueryClient, QueryFunction } from "@tanstack/react-query";

async function throwIfResNotOk(res: Response) {
  if (!res.ok) {
    const text = (await res.text()) || res.statusText;
    
    // Parse error message if JSON
    let errorMessage = text;
    try {
      const parsed = JSON.parse(text);
      if (parsed.message) {
        errorMessage = parsed.message;
      }
    } catch {
      // Not JSON, use raw text
    }
    
    // Handle specific error cases
    if (res.status === 403 && errorMessage.includes('CSRF')) {
      throw new Error('Failed to post: Your session may have expired. Please refresh the page and try again.');
    }
    
    if (res.status === 401) {
      throw new Error('Session expired. Please log in again.');
    }
    
    throw new Error(`${res.status}: ${errorMessage}`);
  }
}

// CSRF token getter - will be set by the app
let getCsrfToken: (() => string | null) | null = null;
let onSessionExpired: (() => void) | null = null;
let refreshCsrfToken: (() => Promise<void>) | null = null;

export function setCsrfTokenGetter(getter: () => string | null) {
  getCsrfToken = getter;
}

export function setSessionExpiredHandler(handler: () => void) {
  onSessionExpired = handler;
}

export function setCsrfTokenRefresher(refresher: () => Promise<void>) {
  refreshCsrfToken = refresher;
}

// Wait for CSRF token with timeout
async function waitForCsrfToken(maxWaitMs = 10000): Promise<string | null> {
  const startTime = Date.now();
  
  while (Date.now() - startTime < maxWaitMs) {
    const token = getCsrfToken?.();
    if (token) {
      return token;
    }
    
    // Wait 100ms before checking again
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  
  return null;
}

export async function apiRequest(
  method: string,
  url: string,
  data?: unknown | undefined,
): Promise<Response> {
  const headers: Record<string, string> = {};

  if (data) {
    headers["Content-Type"] = "application/json";
  }

  // Session authentication now via httpOnly cookies (sent automatically with credentials: "include")
  // No need to add Authorization header - cookies are XSS-safe and automatically attached

  // Endpoints that don't require CSRF protection (unauthenticated endpoints)
  const csrfExemptEndpoints = [
    '/api/users/anonymous',        // Initial user creation
    '/api/logout',                 // Logout doesn't require CSRF
    '/api/auth/login',             // Password login (unauthenticated)
    '/api/auth/magic-link',        // Magic link request (unauthenticated)
    '/api/auth/password-reset'     // Password reset request (unauthenticated)
  ];

  // Add CSRF token for state-changing requests (except exempt endpoints)
  const stateChangingMethods = ['POST', 'PUT', 'PATCH', 'DELETE'];
  const requiresCsrf = stateChangingMethods.includes(method.toUpperCase()) && 
                       !csrfExemptEndpoints.includes(url);

  if (requiresCsrf) {
    let csrfToken = getCsrfToken?.();
    
    // If no token available, try to refresh it first
    if (!csrfToken && refreshCsrfToken) {
      console.log('No CSRF token available, attempting to refresh...');
      await refreshCsrfToken();
      csrfToken = getCsrfToken?.();
    }
    
    // If still no token, wait for it (with timeout)
    if (!csrfToken) {
      console.log('Waiting for CSRF token...');
      csrfToken = await waitForCsrfToken();
    }
    
    if (csrfToken) {
      headers["X-CSRF-Token"] = csrfToken;
    } else {
      throw new Error('Failed to post: Unable to obtain security token. Please refresh the page and try again.');
    }
  }

  const res = await fetch(url, {
    method,
    headers,
    body: data ? JSON.stringify(data) : undefined,
    credentials: "include", // Send httpOnly cookies automatically
  });

  // Detect session expiration and trigger handler
  if (res.status === 401 && onSessionExpired) {
    onSessionExpired();
  }

  await throwIfResNotOk(res);
  return res;
}

type UnauthorizedBehavior = "returnNull" | "throw";
export const getQueryFn: <T>(options: {
  on401: UnauthorizedBehavior;
}) => QueryFunction<T> =
  ({ on401: unauthorizedBehavior }) =>
  async ({ queryKey }) => {
    // Session authentication now via httpOnly cookies (sent automatically with credentials: "include")
    // No need to add Authorization header - cookies are XSS-safe and automatically attached

    const res = await fetch(queryKey.join("/") as string, {
      credentials: "include", // Send httpOnly cookies automatically
    });

    if (res.status === 401) {
      // returnNull queries tolerate being unauthenticated (optional-auth reads) —
      // stay graceful. A throw-mode query expected a valid session, so a 401 means
      // it expired: trigger the same logout path mutations use (apiRequest above),
      // so a background GET doesn't leave the user in a stale half-authed state.
      if (unauthorizedBehavior === "returnNull") return null;
      onSessionExpired?.();
    }

    await throwIfResNotOk(res);
    return await res.json();
  };

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      queryFn: getQueryFn({ on401: "throw" }),
      refetchInterval: false,
      refetchOnWindowFocus: false,
      staleTime: Infinity,
      retry: false,
    },
    mutations: {
      retry: false,
      onError: (error) => {
        console.error('Mutation error:', error);
      },
    },
  },
});
