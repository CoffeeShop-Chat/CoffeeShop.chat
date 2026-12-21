import * as Keychain from 'react-native-keychain';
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
const mockKeychain: Record<string, string> = {};
let mockKeychainBroken = false;
jest.mock('react-native-keychain', () => ({
  STORAGE_TYPE: {AES_GCM_NO_AUTH: 'KeystoreAESGCM_NoAuth'},
  getGenericPassword: jest.fn(async ({service}: {service: string}) => {
    if (mockKeychainBroken) {
      throw new Error('keystore unavailable');
    }
    return service in mockKeychain ? {password: mockKeychain[service]} : false;
  }),
  setGenericPassword: jest.fn(async (_user: string, password: string, {service}: {service: string}) => {
    mockKeychain[service] = password;
    return true;
  }),
  resetGenericPassword: jest.fn(async ({service}: {service: string}) => {
    delete mockKeychain[service];
    return true;
  }),
}));

import {migrateLegacySignIn} from './legacySignInMigration';

const SERVER = 'https://coffeeshop.chat';
const cachedUser = JSON.stringify({id: 'u1', username: 'returning_user', interests: ['Coffee']});

beforeEach(() => {
  mockStore.clear();
  for (const key of Object.keys(mockKeychain)) {
    delete mockKeychain[key];
  }
  mockKeychainBroken = false;
});

describe('migrateLegacySignIn', () => {
  it("moves the old version's cached user and CSRF token to that server's keys", async () => {
    mockStore.set('user', cachedUser);
    mockKeychain.csrf_token = 'old-csrf';

    await migrateLegacySignIn(SERVER);

    expect(mockStore.get('user:coffeeshop.chat')).toBe(cachedUser);
    expect(mockStore.has('user')).toBe(false);
    expect(Keychain.setGenericPassword).toHaveBeenCalledWith(
      'csrf_token',
      'old-csrf',
      expect.objectContaining({storage: 'KeystoreAESGCM_NoAuth'}),
    );
    expect(mockKeychain).toEqual({'csrf_token:coffeeshop.chat': 'old-csrf'});
    expect(mockStore.get('@signin_per_server_v1')).toBe('1');
  });

  it('a fresh install has nothing to move and is only marked done', async () => {
    await migrateLegacySignIn(SERVER);
    expect([...mockStore.keys()]).toEqual(['@signin_per_server_v1']);
    expect(mockKeychain).toEqual({});
  });

  it('runs once: a later launch never touches the per-server data again', async () => {
    await migrateLegacySignIn(SERVER);
    // Signed in since, and something (a downgrade, a restore) left a stale old-style value behind.
    mockStore.set('user:coffeeshop.chat', cachedUser);
    mockStore.set('user', JSON.stringify({id: 'stale'}));
    mockKeychain.csrf_token = 'stale-csrf';
    mockKeychain['csrf_token:coffeeshop.chat'] = 'current-csrf';

    await migrateLegacySignIn(SERVER);

    expect(mockStore.get('user:coffeeshop.chat')).toBe(cachedUser);
    expect(mockKeychain['csrf_token:coffeeshop.chat']).toBe('current-csrf');
  });

  it('never throws, and tries again next launch if it could not finish', async () => {
    mockStore.set('user', cachedUser);
    mockKeychainBroken = true;
    const errors = jest.spyOn(console, 'error').mockImplementation(() => {});
    try {
      await expect(migrateLegacySignIn(SERVER)).resolves.toBeUndefined();
    } finally {
      errors.mockRestore();
    }
    expect(mockStore.has('@signin_per_server_v1')).toBe(false);
    // The cached user was already moved; the retry finishes the rest.
    mockKeychainBroken = false;
    mockKeychain.csrf_token = 'old-csrf';
    await migrateLegacySignIn(SERVER);
    expect(mockStore.get('user:coffeeshop.chat')).toBe(cachedUser);
    expect(mockKeychain).toEqual({'csrf_token:coffeeshop.chat': 'old-csrf'});
    expect(mockStore.get('@signin_per_server_v1')).toBe('1');
  });
});
