import {Linking} from 'react-native';
import apiClient from '@services/apiClient';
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

/**
 * Setup deep link listener
 */
export function setupDeepLinkListener(
  callback: (data: DeepLinkData) => void,
): () => void {
  // Handle initial URL (app opened from deep link)
  Linking.getInitialURL().then(url => {
    if (url) {
      const data = parseDeepLink(url);
      if (data.type) {
        callback(data);
      }
    }
  });

  // Handle subsequent deep links (app already open)
  const subscription = Linking.addEventListener('url', event => {
    const data = parseDeepLink(event.url);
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
