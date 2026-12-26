/**
 * CoffeeShop.Chat Mobile App
 * React Native implementation with TypeScript
 *
 * @format
 */

import React from 'react';
import {StatusBar} from 'react-native';
import {SafeAreaProvider} from 'react-native-safe-area-context';
import {QueryClientProvider} from '@tanstack/react-query';
import {PaperProvider} from 'react-native-paper';
import {cafeLightTheme, cafeDarkTheme} from '@/theme/cafeQuotidien';

// Contexts
import {ThemeProvider, useThemeContext} from '@contexts/ThemeContext';
import {ServerProvider} from '@contexts/ServerContext';
import {UserProvider} from '@contexts/UserContext';
import {WebSocketProvider} from '@contexts/WebSocketContext';
import {NotificationProvider} from '@contexts/NotificationContext';

// Navigation
import {AppNavigator} from '@navigation/AppNavigator';

// Query client
import {queryClient} from '@services/queryClient';
import {useRefreshChatsOnReturn} from '@/hooks/useRefreshChatsOnReturn';
import {NewMessageBanner} from '@components/NewMessageBanner';

function AppContent() {
  const {isDarkMode} = useThemeContext();
  const theme = isDarkMode ? cafeDarkTheme : cafeLightTheme;
  useRefreshChatsOnReturn();

  return (
    <PaperProvider theme={theme}>
      {/* Waits for the saved server choice, and remounts everything below when it changes. */}
      <ServerProvider>
        <UserProvider>
          <NotificationProvider>
            <WebSocketProvider>
              <StatusBar
                barStyle={isDarkMode ? 'light-content' : 'dark-content'}
                backgroundColor={theme.colors.background}
              />
              <AppNavigator />
              {/* After the navigator, so it draws above every screen. */}
              <NewMessageBanner />
            </WebSocketProvider>
          </NotificationProvider>
        </UserProvider>
      </ServerProvider>
    </PaperProvider>
  );
}

function App() {
  return (
    <SafeAreaProvider>
      <QueryClientProvider client={queryClient}>
        <ThemeProvider>
          <AppContent />
        </ThemeProvider>
      </QueryClientProvider>
    </SafeAreaProvider>
  );
}

export default App;
