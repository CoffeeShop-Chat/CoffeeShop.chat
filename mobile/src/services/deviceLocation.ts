import {Platform} from 'react-native';
import Geolocation from 'react-native-geolocation-service';
import {
  request,
  requestMultiple,
  checkLocationAccuracy,
  requestLocationAccuracy,
  PERMISSIONS,
  RESULTS,
} from 'react-native-permissions';

/**
 * Key of the purpose string iOS shows in its one-time "precise location" prompt. It must
 * exist under NSLocationTemporaryUsageDescriptionDictionary in ios/CoffeeShopMobile/Info.plist
 * (pinned by deviceLocation.test.ts) — iOS rejects a key it cannot find.
 */
export const IOS_PRECISE_PURPOSE_KEY = 'JoinCheck';

export type DeviceLocationProblem = 'simulated' | 'denied' | 'imprecise' | 'unavailable';

export class DeviceLocationError extends Error {
  problem: DeviceLocationProblem;
  constructor(problem: DeviceLocationProblem) {
    super(problem);
    this.name = 'DeviceLocationError';
    this.problem = problem;
  }
}

/**
 * Ask for location permission and resolve ONE position fix. No alerts, no UI
 * state — callers decide what to show. Rejects with DeviceLocationError:
 * 'denied' (permission not granted), 'imprecise' (only approximate location
 * allowed: Android "Approximate", iOS "Precise: Off") or 'unavailable' (no fix /
 * native failure).
 * Defaults to a fresh fix (maximumAge 0): proof of presence must not be a cached one.
 */
export async function getDevicePosition(
  options: {maximumAge?: number} = {},
): Promise<{latitude: number; longitude: number}> {
  try {
    if (Platform.OS === 'ios') {
      if ((await request(PERMISSIONS.IOS.LOCATION_WHEN_IN_USE)) !== RESULTS.GRANTED) {
        throw new DeviceLocationError('denied');
      }
      if (await iosAccuracyIsReduced()) {
        throw new DeviceLocationError('imprecise');
      }
    } else {
      // Android 12+ lets the user pick Approximate, which grants coarse but not fine.
      const fine = PERMISSIONS.ANDROID.ACCESS_FINE_LOCATION;
      const coarse = PERMISSIONS.ANDROID.ACCESS_COARSE_LOCATION;
      const result = await requestMultiple([fine, coarse]);
      if (result[fine] !== RESULTS.GRANTED) {
        // 'imprecise' tells the user to tap again and allow precise location. That only works
        // while Android will still show the upgrade dialog; once precise is BLOCKED
        // ("Keep approximate location") the only way left is Settings -> 'denied'.
        const canUpgrade = result[coarse] === RESULTS.GRANTED && result[fine] !== RESULTS.BLOCKED;
        throw new DeviceLocationError(canUpgrade ? 'imprecise' : 'denied');
      }
    }
  } catch (error) {
    throw error instanceof DeviceLocationError ? error : new DeviceLocationError('unavailable');
  }

  return new Promise((resolve, reject) => {
    Geolocation.getCurrentPosition(
      position => {
        if (position.mocked === true) {
          reject(new DeviceLocationError('simulated'));
          return;
        }
        resolve({latitude: position.coords.latitude, longitude: position.coords.longitude});
      },
      () => reject(new DeviceLocationError('unavailable')),
      {...FIX_OPTIONS, maximumAge: options.maximumAge ?? 0},
    );
  });
}

/**
 * Options for one position fix, shared with LocationSelector.
 * forceRequestLocation (Android): when Google's "Location Accuracy" setting is off, Android
 * offers to turn it on. Without this flag the library fails the moment the person taps
 * "No thanks" — although GPS alone can still give a fix — and the dialog returns on every
 * retry, so declining was a dead end. With it, a "no" simply carries on with GPS.
 */
export const FIX_OPTIONS = {enableHighAccuracy: true, timeout: 15000, forceRequestLocation: true} as const;

/**
 * iOS 14+: with "Precise: Off" a fix can be kilometres out. Ask once for precise
 * location for this session (iOS shows its own prompt, each time this is called) and
 * report whether the app is still limited to an approximate position.
 * Best effort: if the accuracy calls themselves fail, carry on to the fix — the server
 * decides who is nearby, so the worst case is a "too far" answer, not a dead end.
 */
async function iosAccuracyIsReduced(): Promise<boolean> {
  try {
    if ((await checkLocationAccuracy()) !== 'reduced') {
      return false;
    }
    return (await requestLocationAccuracy({purposeKey: IOS_PRECISE_PURPOSE_KEY})) !== 'full';
  } catch {
    return false;
  }
}
