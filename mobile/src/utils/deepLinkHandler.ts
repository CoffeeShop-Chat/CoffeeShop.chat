import {Linking} from 'react-native';
import apiClient from '@services/apiClient';
import {getActiveServer} from '@services/serverStore';
import {parseDeepLink, type DeepLinkData} from './parseDeepLink';

// Pure URL parsing lives in ./parseDeepLink (unit-tested, no native imports).
export {parseDeepLink};
export type {DeepLinkData};

/**
 * Handle email verification deep link
 */
export async function handleEmailVerification(
  token: string,
): Promise<{success: boolean; message: string}> {
  try {
    await apiClient.get(`/api/users/verify-email/${token}`);
    return {
      success: true,
      message: 'Email verified successfully! You can now log in.',
    };
  } catch (error: any) {
    return {
      success: false,
      message: error.message || 'Verification failed. The link may be expired.',
    };
  }
}

/**
 * Handle magic link login
 */
export async function handleMagicLinkLogin(
  token: string,
): Promise<{success: boolean; user?: any; message: string}> {
  try {
    const response = await apiClient.get<{user: any}>(
      `/api/auth/magic-link/${token}`,
    );
    return {
      success: true,
      user: response.user,
      message: 'Logged in successfully!',
    };
  } catch (error: any) {
    return {
      success: false,
      message: error.message || 'Login failed. The link may be expired.',
    };
  }
}

// The link that launched the app is acted on ONCE per app run. This listener is
// set up again whenever the navigator is mounted again — which a switch of
// server does — and the platform keeps answering getInitialURL() with the same
// link; without this guard a switch would act on the launch link a second time.
let initialUrlHandled = false;

/**
 * Setup deep link listener
 */
export function setupDeepLinkListener(
  callback: (data: DeepLinkData) => void,
): () => void {
  // Handle initial URL (app opened from deep link)
  if (!initialUrlHandled) {
    initialUrlHandled = true;
    Linking.getInitialURL().then(url => {
      if (url) {
        const data = parseDeepLink(url, getActiveServer());
        if (data.type) {
          callback(data);
        }
      }
    });
  }

  // Handle subsequent deep links (app already open)
  const subscription = Linking.addEventListener('url', event => {
    const data = parseDeepLink(event.url, getActiveServer());
    if (data.type) {
      callback(data);
    }
  });

  // Return cleanup function
  return () => {
    subscription.remove();
  };
}

export default {
  parseDeepLink,
  handleEmailVerification,
  handleMagicLinkLogin,
  setupDeepLinkListener,
};
