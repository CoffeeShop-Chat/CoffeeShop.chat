import React, {
  createContext,
  useContext,
  useEffect,
  useState,
  useCallback,
  ReactNode,
} from 'react';
import {Platform, PermissionsAndroid, Alert} from 'react-native';
import messaging, {
  FirebaseMessagingTypes,
} from '@react-native-firebase/messaging';
import firebase from '@react-native-firebase/app';
import {useUser} from './UserContext';
import apiClient from '@services/apiClient';
import {navigate} from '@navigation/navigationService';

export interface NotificationPayload {
  type: 'message' | 'post_like' | 'post_comment' | 'new_post' | 'rating';
  title: string;
  body: string;
  data?: {
    userId?: string;
    username?: string;
    postId?: string;
    messageId?: string;
    [key: string]: any;
  };
}

interface NotificationContextType {
  fcmToken: string | null;
  hasPermission: boolean;
  requestPermission: () => Promise<boolean>;
  refreshToken: () => Promise<void>;
}

const NotificationContext = createContext<NotificationContextType | undefined>(
  undefined,
);

export function NotificationProvider({children}: {children: ReactNode}) {
  const [fcmToken, setFcmToken] = useState<string | null>(null);
  const [hasPermission, setHasPermission] = useState(false);
  const {user} = useUser();

  /**
   * Request notification permission
   * - iOS: Uses Firebase's requestPermission which handles both permission dialog and registration
   * - Android 13+: Requires explicit POST_NOTIFICATIONS permission
   * - Android < 13: Permissions granted at install time
   */
  const requestPermission = useCallback(async (): Promise<boolean> => {
    try {
      // iOS uses Firebase's requestPermission which handles the iOS permission dialog
      if (Platform.OS === 'ios') {
        const authStatus = await messaging().requestPermission();
        const enabled =
          authStatus === messaging.AuthorizationStatus.AUTHORIZED ||
          authStatus === messaging.AuthorizationStatus.PROVISIONAL;

        setHasPermission(enabled);
        return enabled;
      }

      // Android 13+ requires explicit POST_NOTIFICATIONS permission
      if (Platform.OS === 'android' && Platform.Version >= 33) {
        const granted = await PermissionsAndroid.request(
          PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS,
        );

        if (granted === PermissionsAndroid.RESULTS.GRANTED) {
          console.log('Notification permission granted');
          setHasPermission(true);
          return true;
        } else {
          console.log('Notification permission denied');
          setHasPermission(false);
          return false;
        }
      }

      // For Android < 13, permissions are granted at install time
      const authStatus = await messaging().requestPermission();
      const enabled =
        authStatus === messaging.AuthorizationStatus.AUTHORIZED ||
        authStatus === messaging.AuthorizationStatus.PROVISIONAL;

      setHasPermission(enabled);
      return enabled;
    } catch (error) {
      console.error('Error requesting notification permission:', error);
      return false;
    }
  }, []);

  /**
   * Get or refresh FCM token
   */
  const refreshToken = useCallback(async () => {
    try {
      // Debug builds ship with a placeholder google-services.json
      // ("current_key": "YOUR_API_KEY"), so messaging().getToken() always
      // fails there with "Please set a valid API key" — benign, but noisy at
      // error level. Skip the fetch entirely when Firebase isn't really
      // configured; a release build with a real key never matches this and
      // falls through to the normal getToken()/console.error path below.
      const apiKey = firebase.app().options.apiKey;
      if (!apiKey || apiKey.startsWith('YOUR_')) {
        console.log(
          'Firebase not configured — FCM disabled (expected in debug builds)',
        );
        return;
      }

      const token = await messaging().getToken();
      console.log('FCM Token:', token);
      setFcmToken(token);

      // Register token with backend if user is authenticated
      if (user && token) {
        await apiClient.post('/api/notifications/register', {
          fcmToken: token,
          platform: Platform.OS,
          deviceInfo: {
            os: Platform.OS,
            osVersion: Platform.Version,
          },
        });
        console.log('FCM token registered with backend');
      }
    } catch (error) {
      console.error('Error getting FCM token:', error);
    }
  }, [user]);

  /**
   * Handle notification press - navigate to relevant screen
   */
  const handleNotificationPress = useCallback((data: any) => {
    if (!data) return;

    const notificationType = data.type;

    switch (notificationType) {
      case 'message':
        // Navigate to chat screen
        if (data.userId && data.username) {
          navigate('MainTabs', {
            screen: 'Chats',
            params: {
              screen: 'Chat',
              params: {
                userId: data.userId,
                username: data.username,
              },
            },
          });
        }
        break;

      case 'post_like':
      case 'post_comment':
        // Navigate to post details
        if (data.postId) {
          navigate('MainTabs', {
            screen: 'Feed',
            params: {
              screen: 'PostDetails',
              params: {postId: data.postId},
            },
          });
        }
        break;

      case 'new_post':
        // Navigate to feed
        navigate('MainTabs', {
          screen: 'Feed',
        });
        break;

      case 'rating':
        // Navigate to profile
        navigate('MainTabs', {
          screen: 'Profile',
        });
        break;

      default:
        console.log('Unknown notification type:', notificationType);
    }
  }, []);

  /**
   * Initialize notifications
   */
  useEffect(() => {
    let unsubscribeOnMessage: (() => void) | undefined;
    let unsubscribeOnNotificationOpenedApp: (() => void) | undefined;

    const initializeNotifications = async () => {
      // Check initial permission status
      const authStatus = await messaging().hasPermission();
      const enabled =
        authStatus === messaging.AuthorizationStatus.AUTHORIZED ||
        authStatus === messaging.AuthorizationStatus.PROVISIONAL;
      setHasPermission(enabled);

      if (enabled) {
        // Get FCM token
        await refreshToken();
      }

      // Handle foreground notifications
      unsubscribeOnMessage = messaging().onMessage(
        async (remoteMessage: FirebaseMessagingTypes.RemoteMessage) => {
          console.log('Foreground notification received:', remoteMessage);

          // Show local notification or custom UI
          const {notification, data} = remoteMessage;
          if (notification) {
            Alert.alert(
              notification.title || 'New Notification',
              notification.body || '',
              [
                {text: 'Dismiss', style: 'cancel'},
                {
                  text: 'View',
                  onPress: () => handleNotificationPress(data),
                },
              ],
            );
          }
        },
      );

      // Handle notification opened from background/quit state
      unsubscribeOnNotificationOpenedApp =
        messaging().onNotificationOpenedApp(
          (remoteMessage: FirebaseMessagingTypes.RemoteMessage) => {
            console.log(
              'Notification opened app from background:',
              remoteMessage,
            );
            handleNotificationPress(remoteMessage.data);
          },
        );

      // Check if app was opened by a notification (from quit state)
      messaging()
        .getInitialNotification()
        .then(remoteMessage => {
          if (remoteMessage) {
            console.log('App opened by notification from quit state');
            handleNotificationPress(remoteMessage.data);
          }
        });
    };

    initializeNotifications();

    // Listen for token refresh
    const unsubscribeOnTokenRefresh = messaging().onTokenRefresh(token => {
      console.log('FCM token refreshed:', token);
      setFcmToken(token);

      if (user) {
        apiClient.post('/api/notifications/register', {
          fcmToken: token,
          platform: Platform.OS,
        });
      }
    });

    return () => {
      unsubscribeOnMessage?.();
      unsubscribeOnNotificationOpenedApp?.();
      unsubscribeOnTokenRefresh();
    };
  }, [user, refreshToken, handleNotificationPress]);

  /**
   * Request permission when user logs in
   */
  useEffect(() => {
    if (user && !hasPermission) {
      // Auto-request permission when user logs in
      requestPermission().then(granted => {
        if (granted) {
          refreshToken();
        }
      });
    }
  }, [user, hasPermission, requestPermission, refreshToken]);

  const value: NotificationContextType = {
    fcmToken,
    hasPermission,
    requestPermission,
    refreshToken,
  };

  return (
    <NotificationContext.Provider value={value}>
      {children}
    </NotificationContext.Provider>
  );
}

export function useNotifications() {
  const context = useContext(NotificationContext);
  if (context === undefined) {
    throw new Error(
      'useNotifications must be used within a NotificationProvider',
    );
  }
  return context;
}

export default NotificationContext;
