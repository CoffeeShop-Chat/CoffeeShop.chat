import React from 'react';
import renderer, {act} from 'react-test-renderer';
import App from '../App';
import {AppNavigator} from '@navigation/AppNavigator';
import apiClient from '@services/apiClient';

// Exercise the signed-out provider tree without reading a device keychain,
// opening a network connection or registering for push notifications.
jest.mock('@services/apiClient', () => ({
  __esModule: true,
  default: {
    get: jest.fn().mockRejectedValue(new Error('401 Unauthorized')),
    clearSession: jest.fn().mockResolvedValue(undefined),
  },
}));
jest.mock('@react-native-cookies/cookies', () => ({
  get: jest.fn(async () => ({})),
}));
jest.mock('react-native-keychain', () => ({
  getGenericPassword: jest.fn(async () => false),
}));
jest.mock('@services/appFirebase', () => ({appFirebaseProjectId: () => null}));
jest.mock('@react-native-firebase/messaging', () => {
  const messaging = () => ({
    hasPermission: async () => 0,
    onMessage: () => () => {},
    onNotificationOpenedApp: () => () => {},
    onTokenRefresh: () => () => {},
    getInitialNotification: async () => null,
  });
  messaging.AuthorizationStatus = {AUTHORIZED: 1, PROVISIONAL: 2};
  return {__esModule: true, default: messaging};
});
jest.mock('@navigation/AppNavigator', () => ({AppNavigator: () => null}));
jest.mock('@navigation/navigationService', () => ({navigate: jest.fn()}));
jest.mock('react-native-safe-area-context', () =>
  require('react-native-safe-area-context/jest/mock').default,
);

test('mounts the navigation boundary for a fresh install', async () => {
  let tree!: renderer.ReactTestRenderer;
  await act(async () => {
    tree = renderer.create(<App />);
  });
  try {
    expect(apiClient.get).toHaveBeenCalledWith(
      '/api/users/me',
      undefined,
      expect.anything(),
    );
    expect(apiClient.clearSession).toHaveBeenCalledTimes(1);
    expect(tree.root.findAllByType(AppNavigator)).toHaveLength(1);
  } finally {
    await act(async () => tree.unmount());
  }
});
