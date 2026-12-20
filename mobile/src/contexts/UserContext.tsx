import BanAppeal from '@components/BanAppeal';
import React, {
  createContext,
  useContext,
  useState,
  useEffect,
  ReactNode,
} from 'react';
import {Alert, Button, Text, ScrollView} from 'react-native';
import AgeVerification from '@components/AgeVerification';
import {onSafetyReview} from '@services/safetyReview';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type {UserWithInterests} from '@shared/schema';
import apiClient from '@services/apiClient';
import {queryClient} from '@services/queryClient';
import {getActiveServer} from '@services/serverStore';
import {userStorageKey} from '@utils/serverAddress';

interface UserContextType {
  user: UserWithInterests | null;
  csrfToken: string | null;
  authReady: boolean;
  setUser: (user: UserWithInterests | null) => void;
  setCsrfToken: (token: string | null) => void;
  logout: () => Promise<void>;
  refreshCsrfToken: () => Promise<void>;
  isAuthenticated: boolean;
}

const UserContext = createContext<UserContextType | undefined>(undefined);
const SESSION_CHECK_TIMEOUT_MS = 5_000;
// After the check cancels its request, how long an answer that is already
// arriving may still take before the check is abandoned.
const SESSION_CHECK_GRACE_MS = 2_000;

export function UserProvider({children}: {children: ReactNode}) {
  const [user, setUserState] = useState<UserWithInterests | null>(null);
  const [csrfToken, setCsrfTokenState] = useState<string | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [banned, setBanned] = useState(false);
  const [review, setReview] = useState('');
  const [checking, setChecking] = useState(false);
  const [reviewVersion, setReviewVersion] = useState(0);
  useEffect(() => onSafetyReview((server, message, isBan) => {
    if (server !== getActiveServer()) return;
    setBanned(!!isBan);
    setReview(message || 'Access is paused for a safety review.');
  }), []);
  const [storageReady, setStorageReady] = useState(false);
  // Each server's cached user lives under its own key (`user:<host>`). The key
  // is fixed for this provider's lifetime: ServerProvider remounts everything
  // below it when the server changes, so a new server gets a new provider.
  const [userKey] = useState(() => userStorageKey(getActiveServer()));

  // Load user from AsyncStorage on mount
  useEffect(() => {
    let active = true;

    const loadUserFromStorage = async () => {
      try {
        const savedUser = await AsyncStorage.getItem(userKey);
        if (active && savedUser) {
          const parsedUser = JSON.parse(savedUser);
          setUserState(parsedUser);
        }
      } catch (error) {
        console.error('Failed to load user from storage:', error);
        await AsyncStorage.removeItem(userKey);
      } finally {
        if (active) {
          setStorageReady(true);
        }
      }
    };

    loadUserFromStorage();
    return () => {
      active = false;
    };
  }, [userKey]);

  // Validate the cookie after storage hydration, including when no user was cached.
  useEffect(() => {
    if (!storageReady) {
      return;
    }

    let active = true;
    const controller = new AbortController();
    let timedOut = false;
    let timeoutId: ReturnType<typeof setTimeout> | undefined;
    let graceId: ReturnType<typeof setTimeout> | undefined;
    // Two steps, because a timer can be merely OVERDUE. When Android's
    // notification prompt puts the app in the background just after the request
    // leaves, nothing reaches JavaScript until the prompt is answered; then the
    // response and this timer are delivered together. So the timer only CANCELS
    // the request: one still in flight ends as a timeout, one whose answer has
    // already arrived is unaffected and wins. The second timer is the backstop
    // for a request that never settles, so the app cannot stay on its splash.
    const abandoned = new Promise<never>((_, reject) => {
      timeoutId = setTimeout(() => {
        timedOut = true;
        controller.abort();
        graceId = setTimeout(
          () => reject(new Error('Session check timed out')),
          SESSION_CHECK_GRACE_MS,
        );
      }, SESSION_CHECK_TIMEOUT_MS);
    });
    const clearTimers = () => {
      if (timeoutId) {
        clearTimeout(timeoutId);
      }
      if (graceId) {
        clearTimeout(graceId);
      }
    };

    const validateSession = async () => {
      try {
        const serverUser = await Promise.race([
          apiClient.get<UserWithInterests>(
            '/api/users/me',
            undefined,
            controller.signal,
          ),
          abandoned,
        ]);
        if (active) {
          setUserState(serverUser);
        }
      } catch (error: any) {
        const message = error instanceof Error ? error.message : '';
        const unauthorized = message.includes('401') || message.includes('Session expired');

        if (unauthorized) {
          if (active) {
            setUserState(null);
          }
          AsyncStorage.removeItem(userKey).catch((cleanupError) => {
            console.error('Failed to clear cached user:', cleanupError);
          });
          apiClient.clearSession().catch((cleanupError) => {
            console.error('Failed to clear session:', cleanupError);
          });
        } else {
          // Our own cancellation surfaces as an AbortError; say what it was.
          console.error(
            'Failed to validate session:',
            timedOut ? new Error('Session check timed out') : error,
          );
        }
      } finally {
        clearTimers();
        if (active) {
          setAuthReady(true);
        }
      }
    };

    validateSession();
    return () => {
      active = false;
      clearTimers();
      controller.abort();
    };
  }, [storageReady, userKey]);

  // Save user to AsyncStorage when it changes
  useEffect(() => {
    if (!storageReady) {
      return;
    }

    const saveUserToStorage = async () => {
      try {
        if (user) {
          await AsyncStorage.setItem(userKey, JSON.stringify(user));
        } else {
          await AsyncStorage.removeItem(userKey);
        }
      } catch (error) {
        console.error('Failed to save user to storage:', error);
      }
    };

    saveUserToStorage();
  }, [storageReady, user, userKey]);

  // Wrapper for setUser that also updates CSRF token if needed
  const setUser = async (newUser: UserWithInterests | null) => {
    setUserState(newUser);
  };

  // Wrapper for setCsrfToken that stores in API client
  const setCsrfToken = async (token: string | null) => {
    setCsrfTokenState(token);
    if (token) {
      await apiClient.storeCsrfToken(token);
    }
  };

  // Refresh CSRF token from server
  const refreshCsrfToken = async () => {
    await apiClient.refreshCsrfToken();
    const token = await apiClient.getCsrfToken();
    setCsrfTokenState(token);
  };

  // Logout function
  const logout = async () => {
    try {
      // Call logout endpoint
      await apiClient.post('/api/logout');
    } catch (error) {
      console.error('Logout request failed:', error);
      // Continue with client-side cleanup even if request fails
    }

    // Clear all client-side state
    setUserState(null);
    setCsrfTokenState(null);
    await AsyncStorage.removeItem(userKey);
    await apiClient.clearSession();
    queryClient.clear();
    setReview('');
  };

  const checkReview = async () => {
    setChecking(true);
    try {
      const current = await apiClient.get<UserWithInterests>('/api/users/me');
      queryClient.clear();
      setUserState(current);
      setReview('');
    } catch (err) {
      setReviewVersion(v => v + 1);
      Alert.alert('Account status', err instanceof Error ? err.message.replace(/^403: /, '') : 'Please try again later.');
    } finally {
      setChecking(false);
    }
  };

  if (review) {
    return (
      <ScrollView contentContainerStyle={{flexGrow: 1, justifyContent: 'center', padding: 32, gap: 20, backgroundColor: '#faf8f4'}}>
        <Text accessibilityRole="header" style={{fontSize: 26, color: '#332820', fontWeight: '700'}}>
          {banned ? 'Account banned' : 'Account under review'}
        </Text>
        {banned ? <BanAppeal key={reviewVersion} /> : <>
        <Text selectable style={{fontSize: 17, lineHeight: 25, color: '#332820'}}>{review}</Text>
        <AgeVerification key={reviewVersion} />
        </>}
        <Button title="Check status" disabled={checking} onPress={checkReview} />
        <Button title="Sign out" disabled={checking} onPress={() => Alert.alert(
          'Sign out?', 'Signing out may permanently lose access to an unlinked account.',
          [{text: 'Cancel', style: 'cancel'}, {text: 'Sign out', onPress: logout}],
        )} />
      </ScrollView>
    );
  }

  const isAuthenticated = !!user;

  return (
    <UserContext.Provider
      value={{
        user,
        csrfToken,
        authReady,
        setUser,
        setCsrfToken,
        logout,
        refreshCsrfToken,
        isAuthenticated,
      }}>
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

export default UserContext;
