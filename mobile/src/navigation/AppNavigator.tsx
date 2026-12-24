import React, {useEffect, useState} from 'react';
import {
  NavigationContainer,
  DefaultTheme as NavDefaultTheme,
  DarkTheme as NavDarkTheme,
} from '@react-navigation/native';
import {adaptNavigationTheme} from 'react-native-paper';
import {cafeLightTheme, cafeDarkTheme, useAppTheme} from '@/theme/cafeQuotidien';
import {useThemeContext} from '@contexts/ThemeContext';
import {navigationRef, navigateWhenReady, flushPendingNavigation} from './navigationService';
import {createBottomTabNavigator} from '@react-navigation/bottom-tabs';
import {createStackNavigator} from '@react-navigation/stack';
import {Text, View, StyleSheet, Alert} from 'react-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import {useUser} from '@contexts/UserContext';
import {
  setupDeepLinkListener,
  handleEmailVerification,
  handleMagicLinkLogin,
  type DeepLinkData,
} from '@utils/deepLinkHandler';
import apiClient from '@services/apiClient';
import type {UserWithInterests} from '@shared/schema';

// Auth screens
import {OnboardingScreen} from '@screens/auth/OnboardingScreen';
import {InviteScreen} from '@screens/auth/InviteScreen';
import {LandingContainer} from '@screens/auth/LandingContainer';
import {RegisterScreen} from '@screens/auth/RegisterScreen';
import {LoginScreen} from '@screens/auth/LoginScreen';
import {MagicLinkScreen} from '@screens/auth/MagicLinkScreen';
import {ForgotPasswordScreen} from '@screens/auth/ForgotPasswordScreen';
import {ResetPasswordScreen} from '@screens/auth/ResetPasswordScreen';

// Onboarding screens
import {TermsOfServiceScreen, ProfileSetupScreen, LocationScreen} from '@screens/onboarding';

// Server choice (reachable signed out, from the welcome screen, and signed in, from Settings)
import {ChooseServerScreen} from '@screens/server/ChooseServerScreen';
import {ConfirmServerScreen} from '@screens/server/ConfirmServerScreen';

// Main screens
import {ActiveUsersScreen} from '@screens/main/ActiveUsersScreen';
import {ConversationsScreen} from '@screens/main/ConversationsScreen';
import {ChatScreen} from '@screens/main/ChatScreen';
import {FeedScreen} from '@screens/main/FeedScreen';
import {CreatePostScreen} from '@screens/main/CreatePostScreen';
import {PostDetailsScreen} from '@screens/main/PostDetailsScreen';
import {ProfileScreen} from '@screens/main/ProfileScreen';
import {EditProfileScreen} from '@screens/main/EditProfileScreen';
import {SettingsScreen} from '@screens/main/SettingsScreen';
import {IgnoredUsersScreen} from '@screens/main/IgnoredUsersScreen';
import {FriendsScreen} from '@screens/main/FriendsScreen';
import {DuelsHubScreen} from '@screens/main/DuelsHubScreen';
import {DuelScreen} from '@screens/main/DuelScreen';

// Custom Café Quotidien bottom tab bar
import CafeTabBar from '@components/CafeTabBar';
import {chatsTabBadge, useUnreadCount} from '@/hooks/useUnreadCount';

const Tab = createBottomTabNavigator();
const Stack = createStackNavigator();

// Chats stack navigator (nested in Chats tab)
function ChatsStackNavigator() {
  return (
    <Stack.Navigator screenOptions={{headerShown: false}}>
      <Stack.Screen name="ConversationsList" component={ConversationsScreen} />
      <Stack.Screen name="Chat" component={ChatScreen} />
    </Stack.Navigator>
  );
}

// Feed stack navigator (nested in Feed tab)
function FeedStackNavigator() {
  return (
    <Stack.Navigator screenOptions={{headerShown: false}}>
      <Stack.Screen name="FeedList" component={FeedScreen} />
      <Stack.Screen name="CreatePost" component={CreatePostScreen} />
      <Stack.Screen name="PostDetails" component={PostDetailsScreen} />
    </Stack.Navigator>
  );
}

// Duels stack navigator (nested in Duels tab)
function DuelsStackNavigator() {
  return (
    <Stack.Navigator screenOptions={{headerShown: false}}>
      <Stack.Screen name="DuelsHub" component={DuelsHubScreen} />
      <Stack.Screen name="Duel" component={DuelScreen} />
    </Stack.Navigator>
  );
}

// Profile stack navigator (nested in Profile tab)
function ProfileStackNavigator() {
  return (
    <Stack.Navigator screenOptions={{headerShown: false}}>
      <Stack.Screen name="ProfileView" component={ProfileScreen} />
      <Stack.Screen name="EditProfile" component={EditProfileScreen} />
      <Stack.Screen name="Settings" component={SettingsScreen} />
      <Stack.Screen name="IgnoredUsers" component={IgnoredUsersScreen} />
      <Stack.Screen name="Friends" component={FriendsScreen} />
    </Stack.Navigator>
  );
}

// Bottom tab navigator for authenticated users
function MainTabNavigator() {
  const unread = useUnreadCount();
  return (
    <Tab.Navigator
      tabBar={props => <CafeTabBar {...props} />}
      screenOptions={({route}) => ({
        headerShown: true,
        tabBarIcon: ({color, size}) => {
          let iconName = 'help-circle';
          switch (route.name) {
            case 'Discover':
              iconName = 'account-search';
              break;
            case 'Chats':
              iconName = 'chat';
              break;
            case 'Feed':
              iconName = 'bulletin-board';
              break;
            case 'Duels':
              iconName = 'trophy';
              break;
            case 'Profile':
              iconName = 'account-circle';
              break;
          }
          return <Icon name={iconName} size={size} color={color} />;
        },
      })}>
      <Tab.Screen
        name="Discover"
        component={ActiveUsersScreen}
        options={{
          tabBarLabel: 'Discover',
          headerShown: false, // ActiveUsersScreen has its own header
        }}
      />
      <Tab.Screen
        name="Chats"
        component={ChatsStackNavigator}
        options={{
          tabBarLabel: 'Chats',
          headerShown: false, // ChatsStackNavigator screens have their own headers
          tabBarBadge: chatsTabBadge(unread),
        }}
      />
      <Tab.Screen
        name="Feed"
        component={FeedStackNavigator}
        options={{
          tabBarLabel: 'Feed',
          headerShown: false, // FeedStackNavigator screens have their own headers
        }}
      />
      <Tab.Screen
        name="Duels"
        component={DuelsStackNavigator}
        options={{
          tabBarLabel: 'Duels',
          headerShown: false, // DuelsStackNavigator screens have their own headers
        }}
      />
      <Tab.Screen
        name="Profile"
        component={ProfileStackNavigator}
        options={{
          tabBarLabel: 'Profile',
          headerShown: false, // ProfileStackNavigator screens have their own headers
        }}
      />
    </Tab.Navigator>
  );
}

/**
 * Deep link handler component
 */
function DeepLinkHandler() {
  const {setUser} = useUser();
  const [isHandling, setIsHandling] = useState(false);

  useEffect(() => {
    const cleanup = setupDeepLinkListener(async (data: DeepLinkData) => {
      if (isHandling) return; // Prevent double handling
      setIsHandling(true);

      try {
        if (data.type === 'verify' && data.token) {
          // Handle email verification
          const result = await handleEmailVerification(data.token);
          if (result.success) {
            // Fetch updated user to refresh emailVerified status
            try {
              const updatedUser = await apiClient.get<UserWithInterests>('/api/users/me');
              setUser(updatedUser);
            } catch (error) {
              console.error('Failed to refresh user:', error);
            }
          }
          Alert.alert(
            result.success ? 'Success' : 'Error',
            result.message,
            [{text: 'OK'}],
          );
        } else if (data.type === 'magic-link' && data.token) {
          // Handle magic link login
          const result = await handleMagicLinkLogin(data.token);
          if (result.success && result.user) {
            setUser(result.user);
            Alert.alert('Success', result.message, [{text: 'OK'}]);
          } else {
            Alert.alert('Error', result.message, [{text: 'OK'}]);
          }
        } else if (data.type === 'password-reset' && data.token) {
          // Navigate to password reset screen
          if (navigationRef.isReady()) {
            (navigationRef as any).navigate('ResetPassword', {token: data.token});
          }
        } else if (data.type === 'server' && data.address) {
          // A share link only fills in the address. Checking it, and the
          // confirmation screen, still stand between the link and a switch.
          navigateWhenReady('ChooseServer', {address: data.address});
        } else if (data.type === 'other-server' && data.host) {
          // A link's token is only ever sent to the server that issued it.
          Alert.alert(
            'Link for another server',
            `This link is for ${data.host}. Switch to that server first, then open the link again.`,
            [{text: 'OK'}],
          );
        }
      } catch (error) {
        console.error('Deep link handling error:', error);
      } finally {
        setIsHandling(false);
      }
    });

    return cleanup;
  }, [setUser, isHandling]);

  return null;
}

// Café-toned React Navigation themes (header/card/background), derived from the Paper themes
// so the navigator chrome (e.g. the Terms header) follows light/dark instead of stock white.
const {LightTheme: cafeNavLightTheme, DarkTheme: cafeNavDarkTheme} = adaptNavigationTheme({
  reactNavigationLight: NavDefaultTheme,
  reactNavigationDark: NavDarkTheme,
  materialLight: cafeLightTheme,
  materialDark: cafeDarkTheme,
});

// Root navigator with authentication flow
export function AppNavigator() {
  const {user, authReady} = useUser();
  const {isDarkMode} = useThemeContext();
  const theme = useAppTheme();

  // Show loading while auth state is being determined
  if (!authReady) {
    return (
      <View style={[styles.container, {backgroundColor: theme.colors.background}]}>
        <Text style={[styles.text, {color: theme.colors.onBackground}]}>Loading...</Text>
      </View>
    );
  }

  // Check if user needs profile setup
  // A user needs profile setup if they're missing key profile fields
  const needsProfileSetup = user && (!user.interests || user.interests.length === 0);

  return (
    <NavigationContainer
      ref={navigationRef}
      onReady={flushPendingNavigation}
      theme={isDarkMode ? cafeNavDarkTheme : cafeNavLightTheme}>
      <DeepLinkHandler />
      <Stack.Navigator screenOptions={{headerShown: false}}>
        {!user ? (
          // Not authenticated - show auth screens
          <>
            <Stack.Screen name="Onboarding" component={OnboardingScreen} />
            <Stack.Screen name="Invite" component={InviteScreen} />
            <Stack.Screen name="Landing" component={LandingContainer} />
            <Stack.Screen
              name="Terms"
              component={TermsOfServiceScreen}
              options={{headerShown: true, title: 'Terms of Service'}}
            />
            <Stack.Screen
              name="Location"
              component={LocationScreen}
              options={{headerShown: true, title: 'Your Location'}}
            />
            <Stack.Screen
              name="Register"
              component={RegisterScreen}
              options={{headerShown: true, title: 'Sign Up'}}
            />
            <Stack.Screen
              name="Login"
              component={LoginScreen}
              options={{headerShown: true, title: 'Log In'}}
            />
            <Stack.Screen
              name="MagicLink"
              component={MagicLinkScreen}
              options={{headerShown: true, title: 'Magic Link'}}
            />
            <Stack.Screen
              name="ForgotPassword"
              component={ForgotPasswordScreen}
              options={{headerShown: true, title: 'Forgot Password'}}
            />
            <Stack.Screen
              name="ResetPassword"
              component={ResetPasswordScreen}
              options={{headerShown: true, title: 'Reset Password'}}
            />
          </>
        ) : needsProfileSetup ? (
          // Authenticated but needs profile setup
          <>
            <Stack.Screen
              name="TermsOfService"
              component={TermsOfServiceScreen}
              options={{headerShown: true, title: 'Terms of Service'}}
            />
            <Stack.Screen
              name="ProfileSetup"
              component={ProfileSetupScreen}
              options={{headerShown: true, title: 'Complete Your Profile'}}
            />
          </>
        ) : (
          // Authenticated with complete profile - show main app
          <Stack.Screen name="MainTabs" component={MainTabNavigator} />
        )}
        {/* Present in every state, and listed last so they are never the first screen.
            The bar carries only the back arrow, as on the design: each screen has its own heading. */}
        <Stack.Screen
          name="ChooseServer"
          component={ChooseServerScreen}
          options={{headerShown: true, title: ''}}
        />
        <Stack.Screen
          name="ConfirmServer"
          component={ConfirmServerScreen}
          options={{headerShown: true, title: ''}}
        />
      </Stack.Navigator>
    </NavigationContainer>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  text: {
    fontSize: 20,
    fontWeight: 'bold',
  },
});

export default AppNavigator;
