import React from 'react';
import renderer, {act} from 'react-test-renderer';
import {PaperProvider} from 'react-native-paper';
import {cafeLightTheme} from '../theme/cafeQuotidien';

const mockStore = new Map<string, string>();
jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: {
    getItem: jest.fn((k: string) => Promise.resolve(mockStore.has(k) ? mockStore.get(k)! : null)),
    setItem: jest.fn((k: string, v: string) => {
      mockStore.set(k, v);
      return Promise.resolve();
    }),
    removeItem: jest.fn((k: string) => {
      mockStore.delete(k);
      return Promise.resolve();
    }),
  },
}));
const mockGet = jest.fn();
const mockClearSession = jest.fn();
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
const mockQueryClear = jest.fn();
jest.mock('@services/queryClient', () => ({queryClient: {clear: () => mockQueryClear()}}));
const mockClearPolicyCache = jest.fn();
jest.mock('@services/joinApi', () => ({joinApi: {clearPolicyCache: () => mockClearPolicyCache()}}));
const mockClearRequiredCache = jest.fn();
jest.mock('@services/inviteApi', () => ({inviteApi: {clearRequiredCache: () => mockClearRequiredCache()}}));
const mockClearAttestationCache = jest.fn();
jest.mock('@services/attestation', () => ({clearAttestationCache: () => mockClearAttestationCache()}));
const mockUnregisterPush = jest.fn();
jest.mock('@services/pushRegistration', () => ({
  unregisterPushFromActiveServer: (...args: unknown[]) => mockUnregisterPush(...args),
}));
const mockMigrate = jest.fn();
jest.mock('@services/legacySignInMigration', () => ({
  migrateLegacySignIn: (...args: unknown[]) => mockMigrate(...args),
}));

import {ServerProvider, useServer} from './ServerContext';
import {UserProvider, useUser} from './UserContext';
import {DEFAULT_SERVER, getActiveServer, loadServerStore} from '@services/serverStore';

const OTHER = 'https://chat.example.org';
const userOnDefault = {id: 'a1', username: 'on_default', interests: ['Coffee']};

let probe: {server: ReturnType<typeof useServer>; user: ReturnType<typeof useUser>} | undefined;
let mounts = 0;
function Probe() {
  probe = {server: useServer(), user: useUser()};
  React.useEffect(() => {
    mounts += 1;
  }, []);
  return null;
}

let tree: renderer.ReactTestRenderer | undefined;
const settle = async () => {
  for (let i = 0; i < 6; i++) {
    await act(async () => {
      await Promise.resolve();
    });
  }
};
const mount = async () => {
  await act(async () => {
    tree = renderer.create(
      <PaperProvider theme={cafeLightTheme}>
        <ServerProvider>
          <UserProvider>
            <Probe />
          </UserProvider>
        </ServerProvider>
      </PaperProvider>,
    );
  });
  await settle();
};

let clearedSessionsOn: string[] = [];
let unregisteredPushOn: string[] = [];

beforeEach(async () => {
  mockStore.clear();
  await loadServerStore(); // back to the default server
  probe = undefined;
  mounts = 0;
  clearedSessionsOn = [];
  unregisteredPushOn = [];
  jest.clearAllMocks();
  mockUnregisterPush.mockImplementation(async () => {
    unregisteredPushOn.push(getActiveServer());
  });
  mockMigrate.mockResolvedValue(undefined);
  // Signed in on the default server; no session anywhere else.
  mockGet.mockImplementation(async () => {
    if (getActiveServer() === DEFAULT_SERVER) {
      return userOnDefault;
    }
    throw new Error('Session expired. Please log in again.');
  });
  mockClearSession.mockImplementation(async () => {
    clearedSessionsOn.push(getActiveServer());
  });
});

afterEach(async () => {
  if (tree) {
    await act(async () => tree!.unmount());
    tree = undefined;
  }
});

describe('ServerProvider start-up', () => {
  it('reads the saved server before anything below it renders, and runs the one-time migration', async () => {
    mockStore.set('@active_server', OTHER);
    await mount();
    expect(probe?.server.server).toBe(OTHER);
    expect(probe?.server.isDefault).toBe(false);
    expect(mockMigrate).toHaveBeenCalledWith(DEFAULT_SERVER);
    // The first request already went to the saved server.
    expect(clearedSessionsOn).toEqual([OTHER]);
  });

  it('starts on the default server when nothing is saved', async () => {
    await mount();
    expect(probe?.server.server).toBe(DEFAULT_SERVER);
    expect(probe?.server.isDefault).toBe(true);
    expect(probe?.user.user).toEqual(userOnDefault);
  });
});

describe('switchServer', () => {
  it("clears what is in memory and keeps the other server's stored sign-in", async () => {
    await mount();
    expect(probe?.user.user).toEqual(userOnDefault);
    expect(mockStore.get('user:coffeeshop.chat')).toBe(JSON.stringify(userOnDefault));
    expect(mounts).toBe(1);

    await act(async () => {
      await probe!.server.switchServer(OTHER);
    });
    await settle();

    // Now on the other server, with nothing carried over…
    expect(probe?.server.server).toBe(OTHER);
    expect(getActiveServer()).toBe(OTHER);
    expect(probe?.user.user).toBeNull();
    expect(probe?.user.authReady).toBe(true);
    expect(mounts).toBe(2); // everything below the provider was mounted afresh
    expect(mockClearPolicyCache).toHaveBeenCalledTimes(1);
    expect(mockClearRequiredCache).toHaveBeenCalledTimes(1);
    expect(mockClearAttestationCache).toHaveBeenCalledTimes(1);
    expect(mockQueryClear).toHaveBeenCalledTimes(1);

    // …and the default server's sign-in untouched on the device.
    expect(mockStore.get('user:coffeeshop.chat')).toBe(JSON.stringify(userOnDefault));
    expect(mockStore.has('user:chat.example.org')).toBe(false);
    expect(clearedSessionsOn).toEqual([OTHER]); // only the server that said "no session"
    // The server being left was asked to stop pushing — while it was still the active one.
    expect(unregisteredPushOn).toEqual([DEFAULT_SERVER]);

    // Switching back goes straight in: the session for that server is still there.
    await act(async () => {
      await probe!.server.switchServer(DEFAULT_SERVER);
    });
    await settle();
    expect(probe?.server.isDefault).toBe(true);
    expect(probe?.user.user).toEqual(userOnDefault);
    expect(mounts).toBe(3);
  });

  it('does nothing when asked for the server it is already on', async () => {
    await mount();
    await act(async () => {
      await probe!.server.switchServer(DEFAULT_SERVER);
    });
    await settle();
    expect(mounts).toBe(1);
    expect(mockQueryClear).not.toHaveBeenCalled();
    expect(mockClearPolicyCache).not.toHaveBeenCalled();
    expect(mockUnregisterPush).not.toHaveBeenCalled();
  });
});
