import { QueryClient, QueryFunction } from "@tanstack/react-query";

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public code?: string,
    /** Whole seconds from the reply's Retry-After header, when it sent one. */
    public retryAfterSeconds?: number,
  ) {
    super(`${status}: ${message}`);
  }
}

async function throwIfResNotOk(res: Response) {
  if (!res.ok) {
    const text = (await res.text()) || res.statusText;
    
    // Parse error message if JSON
    let errorMessage = text;
    let code: string | undefined;
    try {
      const parsed = JSON.parse(text);
      code = parsed.code;
      if (res.status === 403 && parsed.reviewSession === true && typeof window !== 'undefined') {
        window.location.replace("/");
      }
      if (res.status === 403 && parsed.code === "ACCOUNT_BANNED" && typeof window !== "undefined") {
        window.dispatchEvent(new Event("account-banned"));
      }
      if (res.status === 403 && parsed.code === 'SAFETY_REVIEW' && !res.url?.includes('/api/auth/') && typeof window !== 'undefined') {
        window.dispatchEvent(new Event("account-safety-review"));
      }
      if (parsed.message) {
        errorMessage = parsed.message;
      }
    } catch {
      // Not JSON, use raw text
    }
    
    // Handle specific error cases
    if (res.status === 403 && errorMessage.includes('CSRF')) {
      throw new Error('Could not verify this request. Refresh the page and try again.');
    }
    
    // A refused sign-in is not an expired session: show the server's reason.
    if (res.status === 401 && !isPasswordLogin(res.url)) {
      throw new Error('Session expired. Please log in again.');
    }
    
    const retryAfter = Number(res.headers?.get?.('Retry-After'));
    throw new ApiError(res.status, errorMessage, code,
      Number.isInteger(retryAfter) && retryAfter > 0 ? retryAfter : undefined);
  }
}

// One browser can hold two independent sessions at the same time: a regular user
// (sessionToken cookie) and an admin (adminSessionToken cookie). Each session has
// its own CSRF token, and the server checks an /api/admin/* request against the
// admin's. So each session gets its own slot here; sharing one made every admin
// save answer 403 for an admin who was also signed in as a user.
interface CsrfSource {
  get: (() => string | null) | null;
  refresh: (() => Promise<unknown>) | null;
}
const userCsrf: CsrfSource = { get: null, refresh: null };
const adminCsrf: CsrfSource = { get: null, refresh: null };
let onSessionExpired: (() => void) | null = null;

/** True for endpoints authenticated by the admin session rather than the user session. */
const isAdminUrl = (url: string): boolean => url.startsWith('/api/admin/');

/** A 401 from here means a locked or unverified account, not a lost session. */
const isPasswordLogin = (url: string | undefined): boolean => !!url?.endsWith('/api/auth/login');

export function setCsrfTokenGetter(getter: () => string | null) {
  userCsrf.get = getter;
}

export function setSessionExpiredHandler(handler: () => void) {
  onSessionExpired = handler;
}

export function setCsrfTokenRefresher(refresher: () => Promise<unknown>) {
  userCsrf.refresh = refresher;
}

export function setAdminCsrfTokenGetter(getter: () => string | null) {
  adminCsrf.get = getter;
}

export function setAdminCsrfTokenRefresher(refresher: () => Promise<unknown>) {
  adminCsrf.refresh = refresher;
}

// Wait for CSRF token with timeout
async function waitForCsrfToken(source: CsrfSource, maxWaitMs = 10000): Promise<string | null> {
  const startTime = Date.now();
  
  while (Date.now() - startTime < maxWaitMs) {
    const token = source.get?.();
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
  signal?: AbortSignal,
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
                       !csrfExemptEndpoints.includes(url) &&
                       // Finishing a reset: the emailed token is the credential.
                       !url.startsWith('/api/auth/password-reset/');

  const adminRequest = isAdminUrl(url);

  if (requiresCsrf) {
    const csrf = adminRequest ? adminCsrf : userCsrf;
    let csrfToken = csrf.get?.();
    
    // If no token available, try to refresh it first
    if (!csrfToken && csrf.refresh) {
      console.log('No CSRF token available, attempting to refresh...');
      const fresh = await csrf.refresh();
      csrfToken = typeof fresh === "string" ? fresh : csrf.get?.();
    }
    
    // If still no token, wait for it (with timeout)
    if (!csrfToken) {
      console.log('Waiting for CSRF token...');
      csrfToken = await waitForCsrfToken(csrf);
    }
    
    if (csrfToken) {
      headers["X-CSRF-Token"] = csrfToken;
    } else {
      throw new Error('Failed to post: Unable to obtain security token. Please refresh the page and try again.');
    }
  }

  const send = (requestHeaders: Record<string, string>) => fetch(url, {
    method,
    headers: requestHeaders,
    signal,
    body: data ? JSON.stringify(data) : undefined,
    credentials: "include",
  });
  let res = await send(headers);
  // This code is emitted only before the handler runs. Never replay an
  // ambiguous network failure or a refusal from a moderation policy.
  if (requiresCsrf && !adminRequest && res.status === 403 && userCsrf.refresh) {
    const error = await res.clone().json().catch(() => null);
    if (error?.code === "CSRF_INVALID") {
      const token = await userCsrf.refresh();
      if (typeof token === "string" && token) {
        res = await send({ ...headers, "X-CSRF-Token": token });
      }
    }
  }
  // Another tab or the one-hour CSRF expiry can invalidate an otherwise
  // active panel. Retry only the session-bound activity update, once.
  if (url === "/api/admin/session/activity" && res.status === 403 && adminCsrf.refresh) {
    const error = await res.clone().json().catch(() => null);
    if (error?.message === "Invalid CSRF token") {
      const fresh = await adminCsrf.refresh();
      if (typeof fresh === "string" && fresh) {
        res = await send({ ...headers, "X-CSRF-Token": fresh });
      }
    }
  }

  // Detect session expiration and trigger handler. The handler signs the regular
  // user out, so an expired ADMIN session must not trigger it: that would end the
  // user's own session (for an anonymous account, for good).
  if (res.status === 401 && adminRequest && typeof window !== "undefined") {
    window.dispatchEvent(new Event("admin-session-expired"));
  }
  if (res.status === 401 && onSessionExpired && !adminRequest && !isPasswordLogin(url)) {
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
