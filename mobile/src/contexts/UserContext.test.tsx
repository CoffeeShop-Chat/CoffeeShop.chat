import React from 'react';
import renderer, {act} from 'react-test-renderer';

const mockGetItem = jest.fn();
const mockSetItem = jest.fn();
const mockRemoveItem = jest.fn();
const mockGet = jest.fn();
const mockClearSession = jest.fn();

jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: {
    getItem: (...args: unknown[]) => mockGetItem(...args),
    setItem: (...args: unknown[]) => mockSetItem(...args),
    removeItem: (...args: unknown[]) => mockRemoveItem(...args),
  },
}));
jest.mock('@services/apiClient', () => ({
  __esModule: true,
  default: {
    get: (...args: unknown[]) => mockGet(...args),
    clearSession: (...args: unknown[]) => mockClearSession(...args),
    post: jest.fn(),
    refreshCsrfToken: jest.fn(),
    getCsrfToken: jest.fn(),
    storeCsrfToken: jest.fn(),
  },
}));
jest.mock('@services/queryClient', () => ({
  queryClient: {clear: jest.fn()},
}));

import {UserProvider, useUser} from './UserContext';

const returningUser = {
  id: 'returning-user',
  username: 'returning_user',
  interests: [],
};

let latestContext: ReturnType<typeof useUser> | undefined;

function Probe() {
  latestContext = useUser();
  return null;
}

beforeEach(() => {
  latestContext = undefined;
  mockGetItem.mockReset().mockResolvedValue(null);
  mockSetItem.mockReset().mockResolvedValue(undefined);
  mockRemoveItem.mockReset().mockResolvedValue(undefined);
  mockGet.mockReset().mockResolvedValue(returningUser);
  mockClearSession.mockReset().mockResolvedValue(undefined);
});

describe('mobile UserProvider session restoration', () => {
  it('restores a cookie session when AsyncStorage has no cached user', async () => {
    let tree: renderer.ReactTestRenderer;

    await act(async () => {
      tree = renderer.create(
        <UserProvider>
          <Probe />
        </UserProvider>,
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(mockGetItem).toHaveBeenCalledWith('user');
    expect(mockGet).toHaveBeenCalledWith(
      '/api/users/me',
      undefined,
      expect.any(Object),
    );
    expect(latestContext?.user).toEqual(returningUser);
    expect(latestContext?.authReady).toBe(true);
    expect(mockSetItem).toHaveBeenCalledWith('user', JSON.stringify(returningUser));

    await act(async () => tree!.unmount());
  });
});
