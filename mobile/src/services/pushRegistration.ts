import {Platform} from 'react-native';
import apiClient from './apiClient';
import {appFirebaseProjectId} from './appFirebase';
import {isDefaultServer, loadActiveServerInfo} from './serverStore';
import {pushAllowed} from '../utils/serverCopy';

const UNREGISTER_WAIT_MS = 3_000;

// The device token this app run has registered with the ACTIVE server, if any.
let registeredToken: string | null = null;

/**
 * Can push work on the active server? The default server: yes, as before. Any
 * other server: only when it says it sends through the Firebase project this
 * app was built with. Unknown (the server could not be asked) means no.
 */
export async function pushAvailableOnActiveServer(): Promise<boolean> {
  if (isDefaultServer()) {
    return true;
  }
  return pushAllowed(false, await loadActiveServerInfo(), appFirebaseProjectId());
}

/** Give the active server this device's push token. */
export async function registerPushToken(token: string, withDeviceInfo: boolean): Promise<void> {
  await apiClient.post('/api/notifications/register', {
    fcmToken: token,
    platform: Platform.OS,
    ...(withDeviceInfo ? {deviceInfo: {os: Platform.OS, osVersion: Platform.Version}} : {}),
  });
  registeredToken = token;
}

/**
 * Before leaving a server: ask it to stop sending pushes to this device, so a
 * notification from a server the app is no longer on cannot open the wrong
 * conversation. Best effort — never throws, and waits at most three seconds so
 * an unreachable server cannot hold up the switch.
 */
export async function unregisterPushFromActiveServer(): Promise<void> {
  const token = registeredToken;
  registeredToken = null;
  if (!token) {
    return;
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    apiClient.post('/api/notifications/unregister', {fcmToken: token}).catch(() => {}),
    new Promise<void>(resolve => {
      timer = setTimeout(resolve, UNREGISTER_WAIT_MS);
    }),
  ]);
  if (timer) {
    clearTimeout(timer);
  }
}
