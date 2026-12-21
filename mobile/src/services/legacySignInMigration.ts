import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Keychain from 'react-native-keychain';
import {csrfKeychainService, userStorageKey} from '../utils/serverAddress';

const DONE_KEY = '@signin_per_server_v1';
const LEGACY_USER_KEY = 'user';
const LEGACY_CSRF_SERVICE = 'csrf_token';

/**
 * One-time move, on the first run of a version that keeps sign-in data per
 * server. Earlier versions stored one cached user (AsyncStorage `user`) and one
 * CSRF token (Keychain service `csrf_token`), both for the only server they
 * knew. They are moved to that server's keys, so nobody is signed out by the
 * update. `server` is the server the old version talked to: DEFAULT_SERVER.
 *
 * The session cookie itself needs no move — the cookie store already keeps it
 * per host. Never throws: if anything fails the marker is not written and the
 * next launch tries again; the worst case in between is one extra
 * /api/users/me and CSRF fetch.
 */
export async function migrateLegacySignIn(server: string): Promise<void> {
  try {
    if (await AsyncStorage.getItem(DONE_KEY)) {
      return;
    }
    const user = await AsyncStorage.getItem(LEGACY_USER_KEY);
    if (user !== null) {
      await AsyncStorage.setItem(userStorageKey(server), user);
      await AsyncStorage.removeItem(LEGACY_USER_KEY);
    }
    const csrf = await Keychain.getGenericPassword({service: LEGACY_CSRF_SERVICE});
    if (csrf) {
      await Keychain.setGenericPassword('csrf_token', csrf.password, {
        // Android caches this token without prompting during background refresh.
        storage: Keychain.STORAGE_TYPE.AES_GCM_NO_AUTH,
        service: csrfKeychainService(server),
      });
      await Keychain.resetGenericPassword({service: LEGACY_CSRF_SERVICE});
    }
    await AsyncStorage.setItem(DONE_KEY, '1');
  } catch (error) {
    console.error('Failed to move sign-in data to per-server keys:', error);
  }
}
