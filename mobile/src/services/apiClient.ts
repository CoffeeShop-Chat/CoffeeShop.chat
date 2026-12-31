import {ApiError} from '../utils/apiError';
import {notifySafetyReview, notifyAccountBan} from './safetyReview';
import CookieManager from '@react-native-cookies/cookies';
import * as Keychain from 'react-native-keychain';
import {Platform} from 'react-native';
import {getActiveServer} from './serverStore';
import {csrfKeychainService, serverHost} from '../utils/serverAddress';

// Older Android builds used CookieManager.set, which added Domain even
// for host-only sessions. Android stores those two cookie scopes separately.
async function expireAndroidDomainCookie(server: string, name: string) {
  const domain = serverHost(server).replace(/:\d+$/, '');
  await CookieManager.setFromResponse(
    server,
    `${name}=; Domain=${domain}; Path=/; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT`,
  );
}

/**
 * Talks to the ACTIVE server (services/serverStore.ts). Sign-in data is kept
 * per server and never crosses over: cookies are read and written for one
 * server's URL, and each server has its own CSRF token (Keychain service
 * `csrf_token:<host>`). Every method that touches that data takes the server
 * it is for; left out, it means the active server.
 */
class ApiClient {
  // In-memory copy of each server's CSRF token, keyed by server URL.
  private csrfTokens = new Map<string, string>();

  /**
   * Get CSRF token from secure storage
   */
  async getCsrfToken(server: string = getActiveServer()): Promise<string | null> {
    const cached = this.csrfTokens.get(server);
    if (cached) {
      return cached;
    }

    try {
      const credentials = await Keychain.getGenericPassword({
        service: csrfKeychainService(server),
      });
      if (credentials) {
        this.csrfTokens.set(server, credentials.password);
        return credentials.password;
      }
    } catch (error) {
      console.error('Failed to get CSRF token from keychain:', error);
    }

    return null;
  }

  /**
   * Store CSRF token in secure storage
   */
  async storeCsrfToken(token: string, server: string = getActiveServer()): Promise<void> {
    this.csrfTokens.set(server, token);
    try {
      await Keychain.setGenericPassword('csrf_token', token, {
        // Android caches this token without prompting during background refresh.
        storage: Keychain.STORAGE_TYPE.AES_GCM_NO_AUTH,
        service: csrfKeychainService(server),
      });
    } catch (error) {
      console.error('Failed to store CSRF token in keychain:', error);
    }
  }

  /**
   * Refresh CSRF token from server
   */
  async refreshCsrfToken(server: string = getActiveServer()): Promise<void> {
    try {
      // Get CSRF token from the dedicated endpoint
      const cookieString = await this.getCookieHeader(server);
      const response = await fetch(`${server}/api/csrf-token`, {
        method: 'GET',
        credentials: 'include',
        headers: cookieString ? { 'Cookie': cookieString } : {},
      });

      if (response.ok) {
        // CSRF token comes in response body as JSON
        const data = await response.json();
        if (data.csrfToken) {
          await this.storeCsrfToken(data.csrfToken, server);
          console.log('CSRF token refreshed successfully');
        }
      } else {
        console.warn('Failed to refresh CSRF token, status:', response.status);
      }
    } catch (error) {
      console.error('Failed to refresh CSRF token:', error);
    }
  }

  /**
   * Android needs an explicit Cookie header. With credentials included,
   * RCTNetworking on iOS sets Cookie from the native store, then appends
   * supplied headers. A second copy corrupts the session value.
   */
  async getCookieHeader(server: string = getActiveServer()): Promise<string> {
    if (Platform.OS === 'ios') return '';
    try {
      const cookies = await CookieManager.get(server);
      const cookieString = Object.entries(cookies)
        .filter(([name]) => name !== 'signupBudget' || server.endsWith('/api/users/anonymous'))
        .map(([name, cookie]) => `${name}=${cookie.value}`)
        .join('; ');
      return cookieString;
    } catch (error) {
      console.error('Failed to get cookies:', error);
      return '';
    }
  }

  /**
   * Extract and store cookies from response
   */
  async storeCookiesFromResponse(response: Response, server: string = getActiveServer()): Promise<void> {
    try {
      const setCookieHeader = response.headers.get('set-cookie');
      if (setCookieHeader) {
        // Parse Set-Cookie header and store cookies
        // Note: This is simplified - real implementation might need cookie parsing library
        // An Expires date contains a comma. Split only at another cookie name.
        const cookies = setCookieHeader.split(/,(?=\s*[^;,=\s]+=)/);
        for (const cookie of cookies) {
          const [nameValue] = cookie.split(';');
          const [name, value] = nameValue.split('=');
          // Let the native store preserve expiry, security flags and scope.
          const key = name.trim();
          if (key === 'sessionToken' || key === 'signupBudget') {
            if (key === 'sessionToken' && Platform.OS === 'android') {
              await expireAndroidDomainCookie(server, key);
            }
            await CookieManager.setFromResponse(server, cookie.trim());
            continue;
          }
          if (name && value) {
            await CookieManager.set(server, {
              name: name.trim(),
              value: value.trim(),
            });
          }
        }
      }

      // Extract CSRF token if present
      const csrfToken = response.headers.get('X-CSRF-Token');
      if (csrfToken) {
        await this.storeCsrfToken(csrfToken, server);
      }
    } catch (error) {
      console.error('Failed to store cookies from response:', error);
    }
  }

  /**
   * Main request method with cookie management
   */
  async request<T>(
    method: string,
    endpoint: string,
    data?: unknown,
    extraHeaders?: Record<string, string>,
    signal?: AbortSignal,
  ): Promise<T> {
    // The server is fixed for the whole request. If the person switches server
    // while this is in flight, the reply's cookies and CSRF token are still
    // filed under the server that sent them.
    const server = getActiveServer();
    const url = `${server}${endpoint}`;
    const headers: Record<string, string> = {};

    // Add Content-Type for requests with body
    if (data) {
      headers['Content-Type'] = 'application/json';
    }

    // On iOS the native cookie jar also handles the signup-only path.
    const cookieString = await this.getCookieHeader(
      endpoint === '/api/users/anonymous' ? url : server,
    );
    if (cookieString) {
      headers['Cookie'] = cookieString;
    }

    // Endpoints that don't require CSRF protection (login/registration only)
    const csrfExemptEndpoints = [
      '/api/users/anonymous',
      '/api/auth/login',
      '/api/auth/magic-link',
      '/api/auth/password-reset',
      '/api/invite/validate',
      '/api/invite/request',
      '/api/join/check',
    ];

    // Add CSRF token for state-changing requests
    const stateChangingMethods = ['POST', 'PUT', 'PATCH', 'DELETE'];
    const requiresCsrf =
      stateChangingMethods.includes(method.toUpperCase()) &&
      !csrfExemptEndpoints.includes(endpoint) &&
      // Finishing a reset: the emailed token is the credential.
      !endpoint.startsWith('/api/auth/password-reset/');

    if (requiresCsrf) {
      let csrfToken = await this.getCsrfToken(server);

      // If no token, try to refresh
      if (!csrfToken) {
        console.log('No CSRF token available, attempting to refresh...');
        await this.refreshCsrfToken(server);
        csrfToken = await this.getCsrfToken(server);
      }

      if (csrfToken) {
        headers['X-CSRF-Token'] = csrfToken;
      } else {
        throw new Error(
          'Failed to post: Unable to obtain security token. Please refresh and try again.',
        );
      }
    }

    if (extraHeaders) Object.assign(headers, extraHeaders);

    console.log(`API Request: ${method} ${endpoint}`);

    try {
      const response = await fetch(url, {
        method,
        headers,
        body: data ? JSON.stringify(data) : undefined,
        credentials: 'include',
        signal,
      });

      // Store cookies from response
      await this.storeCookiesFromResponse(response, server);

      // Handle non-OK responses
      if (!response.ok) {
        const text = (await response.text()) || response.statusText;

        // Parse error message if JSON
        let errorMessage = text;
        let errorCode: string | undefined;
        try {
          const parsed = JSON.parse(text);
          if (typeof parsed.code === 'string') {
            errorCode = parsed.code;
          }
          if (response.status === 403 && parsed.code === 'ACCOUNT_BANNED') {
            notifyAccountBan(server);
          }
          if (response.status === 403 && parsed.code === 'SAFETY_REVIEW' && (parsed.reviewSession === true || !endpoint.startsWith('/api/auth/'))) {
            notifySafetyReview(server, parsed.message);
          }
          if (parsed.message) {
            errorMessage = parsed.message;
          }
        } catch {
          // Not JSON, use raw text
        }

        // Handle specific error cases - retry CSRF failures once
        if (response.status === 403 && (errorMessage.includes('CSRF') || errorMessage.includes('csrf'))) {
          console.log('CSRF error detected, refreshing token and retrying...');
          // Refresh token and retry once
          await this.refreshCsrfToken(server);
          const newCsrfToken = await this.getCsrfToken(server);
          if (newCsrfToken) {
            headers['X-CSRF-Token'] = newCsrfToken;
            const retryResponse = await fetch(url, {
              method,
              headers,
              body: data ? JSON.stringify(data) : undefined,
              credentials: 'include',
              signal,
            });
            await this.storeCookiesFromResponse(retryResponse, server);
            if (retryResponse.ok) {
              const retryText = await retryResponse.text();
              if (retryText) {
                try {
                  return JSON.parse(retryText);
                } catch {
                  return { data: retryText } as T;
                }
              }
              return {} as T;
            }
          }
          throw new Error(
            'Failed to post: Your session may have expired. Please refresh and try again.',
          );
        }

        // A refused sign-in (locked, or email not verified) is not an expired
        // session: it falls through so the server's reason is shown.
        if (response.status === 401 && endpoint !== '/api/auth/login') {
          // Clear stored credentials on 401 — for the server that said so, no other
          await this.clearSession(server);
          throw new Error('Session expired. Please log in again.');
        }

        const retryAfter = Number(response.headers?.get?.('Retry-After'));
        throw new ApiError(
          response.status,
          errorMessage,
          errorCode,
          Number.isInteger(retryAfter) && retryAfter > 0 ? retryAfter : undefined,
        );
      }

      // Parse and return JSON response
      const responseText = await response.text();
      if (responseText) {
        try {
          return JSON.parse(responseText);
        } catch {
          // If response is not JSON, return it as-is wrapped in an object
          console.warn('Response is not JSON:', responseText.substring(0, 100));
          return { data: responseText } as T;
        }
      }
      return {} as T;
    } catch (error) {
      const err = error as Error;
      // Expected flows — a 401 is handled silently by UserContext (clears the
      // session and routes to welcome) and AbortError is our own timeout/unmount
      // cancel. console.error here only feeds dev LogBox noise.
      // So is a sign-up refused because the server is full or the network
      // address is at its limit: the Location screen shows that and retries.
      const code = (err as {code?: string})?.code;
      const expected =
        err?.name === 'AbortError' ||
        (err?.message ?? '').includes('Session expired') ||
        code === 'SIGNUP_BUSY' ||
        code === 'SIGNUP_NETWORK_LIMIT';
      if (!expected) {
        console.error('API request failed:', error);
      }
      throw error;
    }
  }

  /**
   * Clear ONE server's session data (its cookies and its CSRF token). Never
   * CookieManager.clearAll(): that would sign the person out of every server.
   */
  async clearSession(server: string = getActiveServer()): Promise<void> {
    this.csrfTokens.delete(server);
    try {
      await this.clearCookies(server);
    } catch (error) {
      console.error('Failed to clear cookies:', error);
    }
    try {
      await Keychain.resetGenericPassword({service: csrfKeychainService(server)});
    } catch (error) {
      console.error('Failed to clear CSRF token:', error);
    }
  }

  /**
   * Remove every cookie stored for one server's URL. iOS can delete a cookie by
   * name. Android cannot (CookieManager.clearByName rejects there), so each
   * cookie is overwritten with one that has already expired, which removes it.
   */
  private async clearCookies(server: string): Promise<void> {
    const cookies = await CookieManager.get(server);
    for (const name of Object.keys(cookies)) {
      if (Platform.OS === 'ios') {
        await CookieManager.clearByName(server, name);
      } else {
        await CookieManager.setFromResponse(
          server,
          `${name}=; Path=/; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT`,
        );
        await expireAndroidDomainCookie(server, name);
      }
    }
  }

  /**
   * Convenience methods for common HTTP verbs
   */
  async get<T>(
    endpoint: string,
    extraHeaders?: Record<string, string>,
    signal?: AbortSignal,
  ): Promise<T> {
    return this.request<T>('GET', endpoint, undefined, extraHeaders, signal);
  }

  async post<T>(endpoint: string, data?: unknown, extraHeaders?: Record<string, string>): Promise<T> {
    return this.request<T>('POST', endpoint, data, extraHeaders);
  }

  async put<T>(endpoint: string, data?: unknown): Promise<T> {
    return this.request<T>('PUT', endpoint, data);
  }

  async patch<T>(endpoint: string, data?: unknown): Promise<T> {
    return this.request<T>('PATCH', endpoint, data);
  }

  async delete<T>(endpoint: string): Promise<T> {
    return this.request<T>('DELETE', endpoint);
  }
}

// Export singleton instance
export const apiClient = new ApiClient();
export default apiClient;
