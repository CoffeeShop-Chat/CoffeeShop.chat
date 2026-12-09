import React from 'react';
import renderer, {act} from 'react-test-renderer';

const mockMessaging = {
  requestPermission: jest.fn(),
  hasPermission: jest.fn(),
  getToken: jest.fn(),
  onMessage: jest.fn(),
  onNotificationOpenedApp: jest.fn(),
  getInitialNotification: jest.fn(),
  onTokenRefresh: jest.fn(),
};
jest.mock('@react-native-firebase/messaging', () => {
  const messaging: any = () => mockMessaging;
  messaging.AuthorizationStatus = {NOT_DETERMINED: -1, DENIED: 0, AUTHORIZED: 1, PROVISIONAL: 2};
  return {__esModule: true, default: messaging};
});
let mockUser: {id: string} | null = {id: 'u1'};
jest.mock('./UserContext', () => ({useUser: () => ({user: mockUser})}));
jest.mock('@navigation/navigationService', () => ({navigate: jest.fn()}));
let mockAppProject: string | null = 'app-project';
jest.mock('@services/appFirebase', () => ({appFirebaseProjectId: () => mockAppProject}));
const mockPushAvailable = jest.fn();
const mockRegisterPushToken = jest.fn();
jest.mock('@services/pushRegistration', () => ({
  pushAvailableOnActiveServer: (...a: unknown[]) => mockPushAvailable(...a),
  registerPushToken: (...a: unknown[]) => mockRegisterPushToken(...a),
}));

import {NotificationProvider, useNotifications} from './NotificationContext';

let ctx: ReturnType<typeof useNotifications> | undefined;
function Probe() {
  ctx = useNotifications();
  return null;
}

let tree: renderer.ReactTestRenderer | undefined;
const mount = async () => {
  await act(async () => {
    tree = renderer.create(
      <NotificationProvider>
        <Probe />
      </NotificationProvider>,
    );
  });
  for (let i = 0; i < 6; i++) {
    await act(async () => {
      await Promise.resolve();
    });
  }
};

beforeEach(() => {
  jest.clearAllMocks();
  ctx = undefined;
  mockUser = {id: 'u1'};
  mockAppProject = 'app-project';
  mockMessaging.hasPermission.mockResolvedValue(1); // already granted
  mockMessaging.requestPermission.mockResolvedValue(1);
  mockMessaging.getToken.mockResolvedValue('device-token');
  mockMessaging.onMessage.mockReturnValue(jest.fn());
  mockMessaging.onNotificationOpenedApp.mockReturnValue(jest.fn());
  mockMessaging.getInitialNotification.mockResolvedValue(null);
  mockMessaging.onTokenRefresh.mockReturnValue(jest.fn());
  mockRegisterPushToken.mockResolvedValue(undefined);
  jest.spyOn(console, 'log').mockImplementation(() => {});
});

afterEach(async () => {
  if (tree) {
    await act(async () => tree!.unmount());
    tree = undefined;
  }
  (console.log as jest.Mock).mockRestore();
});

describe('NotificationProvider — where push can work', () => {
  beforeEach(() => mockPushAvailable.mockResolvedValue(true));

  it('registers the device token with the server', async () => {
    await mount();
    expect(ctx?.pushAvailable).toBe(true);
    expect(ctx?.fcmToken).toBe('device-token');
    expect(mockRegisterPushToken).toHaveBeenCalledWith('device-token', true);
  });

  it('asks for permission when it has not been granted yet', async () => {
    mockMessaging.hasPermission.mockResolvedValue(0);
    await mount();
    expect(mockMessaging.requestPermission).toHaveBeenCalled();
  });
});

describe('NotificationProvider — on a server where push is not available', () => {
  beforeEach(() => mockPushAvailable.mockResolvedValue(false));

  it('registers nothing: the device token is neither fetched nor sent', async () => {
    await mount();
    expect(ctx?.pushAvailable).toBe(false);
    expect(mockMessaging.getToken).not.toHaveBeenCalled();
    expect(mockRegisterPushToken).not.toHaveBeenCalled();
    expect(ctx?.fcmToken).toBeNull();
  });

  it('does not ask for a permission that would do nothing there', async () => {
    mockMessaging.hasPermission.mockResolvedValue(0);
    await mount();
    expect(mockMessaging.requestPermission).not.toHaveBeenCalled();
  });

  it('a token refreshed by Firebase is not sent either', async () => {
    await mount();
    const calls = mockMessaging.onTokenRefresh.mock.calls;
    const onRefresh = calls[calls.length - 1][0] as (token: string) => void;
    await act(async () => {
      onRefresh('new-device-token');
    });
    expect(mockRegisterPushToken).not.toHaveBeenCalled();
  });
});
