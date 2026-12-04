import CookieManager from '@react-native-cookies/cookies';
import * as Keychain from 'react-native-keychain';
import {Platform} from 'react-native';
import {USE_PRODUCTION_SERVER, DEV_SERVER_PORT} from '../config/devServer';

// Android emulator: 10.0.2.2 maps to the host machine's localhost.
// iOS simulator: can use localhost directly.
const getDevBaseUrl = () => {
  if (Platform.OS === 'android') {
    return `http://10.0.2.2:${DEV_SERVER_PORT}`;
  }
  return `http://localhost:${DEV_SERVER_PORT}`;
};

export const API_BASE_URL =
  __DEV__ && !USE_PRODUCTION_SERVER ? getDevBaseUrl() : 'https://coffeeshop.chat';

class ApiClient {
  private baseUrl: string;
  private csrfToken: string | null = null;

  constructor(baseUrl: string) {
    this.baseUrl = baseUrl;
  }

  /**
   * Get CSRF token from secure storage
   */
  async getCsrfToken(): Promise<string | null> {
    if (this.csrfToken) {
      return this.csrfToken;
    }

    try {
      const credentials = await Keychain.getGenericPassword({
        service: 'csrf_token',
      });
      if (credentials) {
        this.csrfToken = credentials.password;
        return this.csrfToken;
      }
    } catch (error) {
      console.error('Failed to get CSRF token from keychain:', error);
    }

    return null;
  }

  /**
   * Store CSRF token in secure storage
   */
  async storeCsrfToken(token: string): Promise<void> {
    this.csrfToken = token;
    try {
      await Keychain.setGenericPassword('csrf_token', token, {
        service: 'csrf_token',
      });
    } catch (error) {
      console.error('Failed to store CSRF token in keychain:', error);
    }
  }

  /**
   * Refresh CSRF token from server
   */
  async refreshCsrfToken(): Promise<void> {
    try {
      // Get CSRF token from the dedicated endpoint
      const cookieString = await this.getCookieHeader();
      const response = await fetch(`${this.baseUrl}/api/csrf-token`, {
        method: 'GET',
        credentials: 'include',
        headers: cookieString ? { 'Cookie': cookieString } : {},
      });

      if (response.ok) {
        // CSRF token comes in response body as JSON
        const data = await response.json();
        if (data.csrfToken) {
          await this.storeCsrfToken(data.csrfToken);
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
   * Get cookies and format as Cookie header string
   */
  async getCookieHeader(): Promise<string> {
    try {
      const cookies = await CookieManager.get(this.baseUrl);
      const cookieString = Object.entries(cookies)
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
  async storeCookiesFromResponse(response: Response): Promise<void> {
    try {
      const setCookieHeader = response.headers.get('set-cookie');
      if (setCookieHeader) {
        // Parse Set-Cookie header and store cookies
        // Note: This is simplified - real implementation might need cookie parsing library
        const cookies = setCookieHeader.split(',');
        for (const cookie of cookies) {
          const [nameValue] = cookie.split(';');
          const [name, value] = nameValue.split('=');
          if (name && value) {
            await CookieManager.set(this.baseUrl, {
              name: name.trim(),
              value: value.trim(),
            });
          }
        }
      }

      // Extract CSRF token if present
      const csrfToken = response.headers.get('X-CSRF-Token');
      if (csrfToken) {
        await this.storeCsrfToken(csrfToken);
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
    const url = `${this.baseUrl}${endpoint}`;
    const headers: Record<string, string> = {};

    // Add Content-Type for requests with body
    if (data) {
      headers['Content-Type'] = 'application/json';
    }

    // CRITICAL: Manually add Cookie header (React Native doesn't do this automatically!)
    const cookieString = await this.getCookieHeader();
    if (cookieString) {
      headers['Cookie'] = cookieString;
    }

    // Endpoints that don't require CSRF protection (login/registration only)
    const csrfExemptEndpoints = [
      '/api/users/anonymous',
      '/api/register',
      '/api/login',
      '/api/auth/login',
      '/api/auth/magic-link',
      '/api/invite/validate',
      '/api/invite/request',
      '/api/join/check',
    ];

    // Add CSRF token for state-changing requests
    const stateChangingMethods = ['POST', 'PUT', 'PATCH', 'DELETE'];
    const requiresCsrf =
      stateChangingMethods.includes(method.toUpperCase()) &&
      !csrfExemptEndpoints.includes(endpoint);

    if (requiresCsrf) {
      let csrfToken = await this.getCsrfToken();

      // If no token, try to refresh
      if (!csrfToken) {
        console.log('No CSRF token available, attempting to refresh...');
        await this.refreshCsrfToken();
        csrfToken = await this.getCsrfToken();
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
        credentials: 'include', // Include for CORS, but cookies need manual management
        signal,
      });

      // Store cookies from response
      await this.storeCookiesFromResponse(response);

      // Handle non-OK responses
      if (!response.ok) {
        const text = (await response.text()) || response.statusText;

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

        // Handle specific error cases - retry CSRF failures once
        if (response.status === 403 && (errorMessage.includes('CSRF') || errorMessage.includes('csrf'))) {
          console.log('CSRF error detected, refreshing token and retrying...');
          // Refresh token and retry once
          await this.refreshCsrfToken();
          const newCsrfToken = await this.getCsrfToken();
          if (newCsrfToken) {
            headers['X-CSRF-Token'] = newCsrfToken;
            const retryResponse = await fetch(url, {
              method,
              headers,
              body: data ? JSON.stringify(data) : undefined,
              credentials: 'include',
              signal,
            });
            await this.storeCookiesFromResponse(retryResponse);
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

        if (response.status === 401) {
          // Clear stored credentials on 401
          await this.clearSession();
          throw new Error('Session expired. Please log in again.');
        }

        throw new Error(`${response.status}: ${errorMessage}`);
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
      const expected =
        err?.name === 'AbortError' || (err?.message ?? '').includes('Session expired');
      if (!expected) {
        console.error('API request failed:', error);
      }
      throw error;
    }
  }

  /**
   * Clear all session data (cookies and CSRF token)
   */
  async clearSession(): Promise<void> {
    try {
      await CookieManager.clearAll();
      await Keychain.resetGenericPassword({service: 'csrf_token'});
      this.csrfToken = null;
    } catch (error) {
      console.error('Failed to clear session:', error);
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
export const apiClient = new ApiClient(API_BASE_URL);
export default apiClient;
