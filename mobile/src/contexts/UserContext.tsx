import React, {
  createContext,
  useContext,
  useState,
  useEffect,
  ReactNode,
} from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type {UserWithInterests} from '@shared/schema';
import apiClient from '@services/apiClient';
import {queryClient} from '@services/queryClient';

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

export function UserProvider({children}: {children: ReactNode}) {
  const [user, setUserState] = useState<UserWithInterests | null>(null);
  const [csrfToken, setCsrfTokenState] = useState<string | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [storageReady, setStorageReady] = useState(false);

  // Load user from AsyncStorage on mount
  useEffect(() => {
    let active = true;

    const loadUserFromStorage = async () => {
      try {
        const savedUser = await AsyncStorage.getItem('user');
        if (active && savedUser) {
          const parsedUser = JSON.parse(savedUser);
          setUserState(parsedUser);
        }
      } catch (error) {
        console.error('Failed to load user from storage:', error);
        await AsyncStorage.removeItem('user');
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
  }, []);

  // Validate the cookie after storage hydration, including when no user was cached.
  useEffect(() => {
    if (!storageReady) {
      return;
    }

    let active = true;
    const controller = new AbortController();
    let timeoutId: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timeoutId = setTimeout(() => {
        controller.abort();
        reject(new Error('Session check timed out'));
      }, SESSION_CHECK_TIMEOUT_MS);
    });

    const validateSession = async () => {
      try {
        const serverUser = await Promise.race([
          apiClient.get<UserWithInterests>(
            '/api/users/me',
            undefined,
            controller.signal,
          ),
          timeout,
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
          AsyncStorage.removeItem('user').catch((cleanupError) => {
            console.error('Failed to clear cached user:', cleanupError);
          });
          apiClient.clearSession().catch((cleanupError) => {
            console.error('Failed to clear session:', cleanupError);
          });
        } else {
          console.error('Failed to validate session:', error);
        }
      } finally {
        if (timeoutId) {
          clearTimeout(timeoutId);
        }
        if (active) {
          setAuthReady(true);
        }
      }
    };

    validateSession();
    return () => {
      active = false;
      if (timeoutId) {
        clearTimeout(timeoutId);
      }
      controller.abort();
    };
  }, [storageReady]);

  // Save user to AsyncStorage when it changes
  useEffect(() => {
    if (!storageReady) {
      return;
    }

    const saveUserToStorage = async () => {
      try {
        if (user) {
          await AsyncStorage.setItem('user', JSON.stringify(user));
        } else {
          await AsyncStorage.removeItem('user');
        }
      } catch (error) {
        console.error('Failed to save user to storage:', error);
      }
    };

    saveUserToStorage();
  }, [storageReady, user]);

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
    await AsyncStorage.removeItem('user');
    await apiClient.clearSession();
    queryClient.clear();
  };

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
