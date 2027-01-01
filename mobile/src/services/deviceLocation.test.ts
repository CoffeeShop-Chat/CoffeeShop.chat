jest.mock('react-native-geolocation-service', () => ({getCurrentPosition: jest.fn()}));
jest.mock('react-native-permissions', () => ({
  request: jest.fn(),
  requestMultiple: jest.fn(),
  checkLocationAccuracy: jest.fn(),
  requestLocationAccuracy: jest.fn(),
  PERMISSIONS: {ANDROID: {ACCESS_FINE_LOCATION: 'android-fine', ACCESS_COARSE_LOCATION: 'android-coarse'}, IOS: {LOCATION_WHEN_IN_USE: 'ios-when-in-use'}},
  RESULTS: {GRANTED: 'granted', DENIED: 'denied', BLOCKED: 'blocked'},
}));

import {Platform} from 'react-native';
import {getDevicePosition, DeviceLocationError, IOS_PRECISE_PURPOSE_KEY} from './deviceLocation';

const permissions = () => require('react-native-permissions');
const geo = () => require('react-native-geolocation-service');

beforeEach(() => {
  permissions().request.mockReset();
  permissions().requestMultiple.mockReset();
  permissions().checkLocationAccuracy.mockReset().mockResolvedValue('full');
  permissions().requestLocationAccuracy.mockReset();
  geo().getCurrentPosition.mockReset();
});

const fixAt = (latitude: number, longitude: number) =>
  geo().getCurrentPosition.mockImplementation((ok: Function) => ok({coords: {latitude, longitude}}));

describe('getDevicePosition', () => {
  it('asks for the platform permission and resolves one fix', async () => {
    permissions().request.mockResolvedValue('granted');
    fixAt(23.81, 90.41);
    await expect(getDevicePosition()).resolves.toEqual({latitude: 23.81, longitude: 90.41});
    expect(permissions().request).toHaveBeenCalledWith('ios-when-in-use');
  });

  it('defaults to a FRESH fix (maximumAge 0) and passes an override through', async () => {
    permissions().request.mockResolvedValue('granted');
    fixAt(1, 2);
    await getDevicePosition();
    expect(geo().getCurrentPosition.mock.calls[0][2]).toMatchObject({enableHighAccuracy: true, timeout: 15000, maximumAge: 0});
    await getDevicePosition({maximumAge: 10000});
    expect(geo().getCurrentPosition.mock.calls[1][2].maximumAge).toBe(10000);
  });

  // Android shows Google's "Location Accuracy" dialog when that setting is off. Without
  // forceRequestLocation the library fails the moment the person taps "No thanks", although
  // GPS alone can still give a fix — and the dialog comes back on every retry, a dead end.
  it('still asks for a fix when the person declines Google\'s accuracy dialog', async () => {
    permissions().request.mockResolvedValue('granted');
    fixAt(1, 2);
    await getDevicePosition();
    expect(geo().getCurrentPosition.mock.calls[0][2].forceRequestLocation).toBe(true);
  });

  it('rejects "denied" when permission is not granted, without asking for a fix', async () => {
    for (const result of ['denied', 'blocked']) {
      permissions().request.mockResolvedValue(result);
      await expect(getDevicePosition()).rejects.toMatchObject({name: 'DeviceLocationError', problem: 'denied'});
    }
    expect(geo().getCurrentPosition).not.toHaveBeenCalled();
  });

  it('rejects "unavailable" when the fix fails or the permission request throws', async () => {
    permissions().request.mockResolvedValue('granted');
    geo().getCurrentPosition.mockImplementation((_ok: Function, fail: Function) => fail({code: 3}));
    await expect(getDevicePosition()).rejects.toBeInstanceOf(DeviceLocationError);
    await expect(getDevicePosition()).rejects.toMatchObject({problem: 'unavailable'});
    permissions().request.mockRejectedValue(new Error('native boom'));
    await expect(getDevicePosition()).rejects.toMatchObject({problem: 'unavailable'});
  });
});

describe('getDevicePosition — iOS precise location', () => {
  beforeEach(() => {
    permissions().request.mockResolvedValue('granted');
  });

  it('full accuracy: resolves a fix without asking for anything more', async () => {
    fixAt(23.81, 90.41);
    await expect(getDevicePosition()).resolves.toEqual({latitude: 23.81, longitude: 90.41});
    expect(permissions().requestLocationAccuracy).not.toHaveBeenCalled();
  });
  it('reduced accuracy (Precise: Off): asks for precise location once, and resolves a fix when allowed', async () => {
    permissions().checkLocationAccuracy.mockResolvedValue('reduced');
    permissions().requestLocationAccuracy.mockResolvedValue('full');
    fixAt(23.81, 90.41);
    await expect(getDevicePosition()).resolves.toEqual({latitude: 23.81, longitude: 90.41});
    expect(permissions().requestLocationAccuracy).toHaveBeenCalledWith({purposeKey: IOS_PRECISE_PURPOSE_KEY});
  });
  it('reduced accuracy kept: rejects "imprecise" without asking for a fix', async () => {
    permissions().checkLocationAccuracy.mockResolvedValue('reduced');
    permissions().requestLocationAccuracy.mockResolvedValue('reduced');
    await expect(getDevicePosition()).rejects.toMatchObject({name: 'DeviceLocationError', problem: 'imprecise'});
    expect(geo().getCurrentPosition).not.toHaveBeenCalled();
  });
  it('permission refused: never asks about accuracy', async () => {
    permissions().request.mockResolvedValue('blocked');
    await expect(getDevicePosition()).rejects.toMatchObject({problem: 'denied'});
    expect(permissions().checkLocationAccuracy).not.toHaveBeenCalled();
  });
  it('the accuracy check itself failing does not block the fix (the server still decides)', async () => {
    permissions().checkLocationAccuracy.mockRejectedValue(new Error('no accuracy handler'));
    fixAt(1, 2);
    await expect(getDevicePosition()).resolves.toEqual({latitude: 1, longitude: 2});
    permissions().checkLocationAccuracy.mockResolvedValue('reduced');
    permissions().requestLocationAccuracy.mockRejectedValue(new Error('unknown purpose key'));
    await expect(getDevicePosition()).resolves.toEqual({latitude: 1, longitude: 2});
  });
});

// The native side cannot run under Jest, so pin the three pieces of iOS configuration the
// calls above depend on. Missing any one of them, iOS never shows a prompt at all.
describe('iOS location configuration', () => {
  // The mobile project has no Node typings, so reach fs/path through require (Jest runs on Node).
  const fs = require('fs');
  const path = require('path');
  const ios = path.join(path.dirname(expect.getState().testPath as string), '..', '..', 'ios');
  const plist: string = fs.readFileSync(path.join(ios, 'CoffeeShopMobile', 'Info.plist'), 'utf8');
  const podfile: string = fs.readFileSync(path.join(ios, 'Podfile'), 'utf8');

  it('Info.plist says why the app wants location', () => {
    const match = plist.match(/<key>NSLocationWhenInUseUsageDescription<\/key>\s*<string>([^<]+)<\/string>/);
    expect(match?.[1].trim().length).toBeGreaterThan(20);
  });
  // The app never asks for "always", but react-native-geolocation-service contains the call, so
  // Apple wants a purpose string for it too (ITMS-90683, build 10). Same words as the one above.
  it('Info.plist has the purpose string Apple asks for because of a library', () => {
    const text = (key: string) =>
      plist.match(new RegExp(`<key>${key}</key>\\s*<string>([^<]+)</string>`))?.[1];
    expect(text('NSLocationAlwaysAndWhenInUseUsageDescription')).toBeTruthy();
    expect(text('NSLocationAlwaysAndWhenInUseUsageDescription')).toBe(
      text('NSLocationWhenInUseUsageDescription'),
    );
  });
  it('Info.plist has a purpose string for the one-time precise-location prompt', () => {
    const dict = plist.match(/<key>NSLocationTemporaryUsageDescriptionDictionary<\/key>\s*<dict>([\s\S]*?)<\/dict>/);
    expect(dict?.[1]).toMatch(new RegExp(`<key>${IOS_PRECISE_PURPOSE_KEY}</key>\\s*<string>[^<]{20,}</string>`));
  });
  it('the Podfile compiles in the two location handlers of react-native-permissions', () => {
    expect(podfile).toContain("react-native-permissions/scripts/setup.rb");
    const call = podfile.match(/^setup_permissions\(\[([\s\S]*?)\]\)/m);
    expect(call?.[1]).toContain("'LocationWhenInUse'");
    expect(call?.[1]).toContain("'LocationAccuracy'");
  });
});

describe('getDevicePosition — Android', () => {
  const original = Platform.OS;
  beforeEach(() => {
    Object.defineProperty(Platform, 'OS', {get: () => 'android', configurable: true});
  });
  afterEach(() => {
    Object.defineProperty(Platform, 'OS', {get: () => original, configurable: true});
  });

  it('fine granted: asks for fine and coarse together and resolves a fix', async () => {
    permissions().requestMultiple.mockResolvedValue({'android-fine': 'granted', 'android-coarse': 'granted'});
    fixAt(23.81, 90.41);
    await expect(getDevicePosition()).resolves.toEqual({latitude: 23.81, longitude: 90.41});
    expect(permissions().requestMultiple).toHaveBeenCalledWith(['android-fine', 'android-coarse']);
    expect(permissions().request).not.toHaveBeenCalled();
  });
  it('coarse only (Approximate): rejects "imprecise" without asking for a fix', async () => {
    permissions().requestMultiple.mockResolvedValue({'android-fine': 'denied', 'android-coarse': 'granted'});
    await expect(getDevicePosition()).rejects.toMatchObject({name: 'DeviceLocationError', problem: 'imprecise'});
    expect(geo().getCurrentPosition).not.toHaveBeenCalled();
  });
  it('precise permanently refused while approximate is granted: "denied" (Settings is the only way left)', async () => {
    permissions().requestMultiple.mockResolvedValue({'android-fine': 'blocked', 'android-coarse': 'granted'});
    await expect(getDevicePosition()).rejects.toMatchObject({problem: 'denied'});
    expect(geo().getCurrentPosition).not.toHaveBeenCalled();
  });
  it('neither granted: "denied"', async () => {
    permissions().requestMultiple.mockResolvedValue({'android-fine': 'blocked', 'android-coarse': 'denied'});
    await expect(getDevicePosition()).rejects.toMatchObject({problem: 'denied'});
    expect(geo().getCurrentPosition).not.toHaveBeenCalled();
  });
  it('requestMultiple throws: "unavailable"', async () => {
    permissions().requestMultiple.mockRejectedValue(new Error('native boom'));
    await expect(getDevicePosition()).rejects.toMatchObject({problem: 'unavailable'});
  });
});

it('never supplies a system-marked simulated reading to the venue check', async () => {
  permissions().request.mockResolvedValue('granted');
  geo().getCurrentPosition.mockImplementation((ok: Function) =>
    ok({mocked: true, coords: {latitude: 1, longitude: 2}}));
  await expect(getDevicePosition()).rejects.toMatchObject({problem: 'simulated'});
});
