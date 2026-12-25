import React, {
  createContext,
  useContext,
  useEffect,
  useState,
  useCallback,
  ReactNode,
} from 'react';
import {Platform, PermissionsAndroid} from 'react-native';
import messaging, {
  FirebaseMessagingTypes,
} from '@react-native-firebase/messaging';
import {useUser} from './UserContext';
import {appFirebaseProjectId} from '@services/appFirebase';
import {pushAvailableOnActiveServer, registerPushToken} from '@services/pushRegistration';
import {navigate} from '@navigation/navigationService';
import {chatInChatsTab} from '@navigation/chatRoute';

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
  /** Whether push can work on the active server; null until that is known. */
  pushAvailable: boolean | null;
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
  // null = not known yet. This provider is remounted when the server changes
  // (ServerProvider), so the answer is about one server for its whole life.
  const [pushAvailable, setPushAvailable] = useState<boolean | null>(null);

  useEffect(() => {
    let active = true;
    pushAvailableOnActiveServer().then(available => {
      if (active) {
        setPushAvailable(available);
      }
    });
    return () => {
      active = false;
    };
  }, []);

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
    // On a server where push cannot work, nothing is fetched and nothing is
    // registered: this device's token is never sent to it.
    if (!pushAvailable) {
      return;
    }
    try {
      // Debug builds ship with a placeholder google-services.json
      // ("current_key": "YOUR_API_KEY"), so messaging().getToken() always
      // fails there with "Please set a valid API key" — benign, but noisy at
      // error level. Skip the fetch entirely when Firebase isn't really
      // configured; a release build with a real key never matches this and
      // falls through to the normal getToken()/console.error path below.
      if (!appFirebaseProjectId()) {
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
        await registerPushToken(token, true);
        console.log('FCM token registered with backend');
      }
    } catch (error) {
      console.error('Error getting FCM token:', error);
    }
  }, [user, pushAvailable]);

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
            params: chatInChatsTab(data.userId, data.username),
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

      case 'duel_challenge':
      case 'duel_turn':
        // A duel is waiting: the Duels tab lists it with a Play button.
        navigate('MainTabs', {screen: 'Duels'});
        break;

      case 'friend_request':
        // The request sits in Discover (Accept / Decline on the person's card).
        navigate('MainTabs', {screen: 'Discover'});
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

          // Nothing is shown here, on purpose. This used to raise a system
          // dialog ("New like — Someone liked your post — DISMISS / VIEW") that
          // blocked the screen until tapped, one per like or comment, stacked
          // (launch test, 2026-12-25). A message that arrives while the app is
          // open already shows the in-app banner from the live connection
          // (NewMessageBanner); likes and comments show as counts in the feed.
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

      if (user && pushAvailable) {
        registerPushToken(token, false).catch(error => {
          console.error('Error registering refreshed FCM token:', error);
        });
      }
    });

    return () => {
      unsubscribeOnMessage?.();
      unsubscribeOnNotificationOpenedApp?.();
      unsubscribeOnTokenRefresh();
    };
  }, [user, pushAvailable, refreshToken, handleNotificationPress]);

  /**
   * Request permission when user logs in
   */
  useEffect(() => {
    // Not on a server where push cannot work: asking for a permission that
    // does nothing there would only confuse.
    if (user && !hasPermission && pushAvailable) {
      // Auto-request permission when user logs in
      requestPermission().then(granted => {
        if (granted) {
          refreshToken();
        }
      });
    }
  }, [user, hasPermission, pushAvailable, requestPermission, refreshToken]);

  const value: NotificationContextType = {
    fcmToken,
    hasPermission,
    pushAvailable,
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
