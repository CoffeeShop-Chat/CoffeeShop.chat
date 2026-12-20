import React from 'react';
import renderer, {act} from 'react-test-renderer';
import {Alert, Platform} from 'react-native';
import {PaperProvider, RadioButton} from 'react-native-paper';
import {cafeLightTheme} from '../theme/cafeQuotidien';
import LocationSelector, {type LocationData} from './LocationSelector';

jest.mock('react-native-geolocation-service', () => ({getCurrentPosition: jest.fn()}));
jest.mock('react-native-permissions', () => ({
  request: jest.fn(),
  PERMISSIONS: {ANDROID: {ACCESS_FINE_LOCATION: 'fine'}, IOS: {LOCATION_WHEN_IN_USE: 'ios-when-in-use'}},
  RESULTS: {GRANTED: 'granted', DENIED: 'denied'},
}));

const permissions = () => require('react-native-permissions');
const geo = () => require('react-native-geolocation-service');

// Reset ONLY our two native mocks between tests (calls + implementation) so
// toHaveBeenCalledTimes counts don't leak across cases. Targeted, not
// jest.resetAllMocks(), to avoid clobbering the RN preset's own internal mocks.
beforeEach(() => {
  permissions().request.mockReset();
  geo().getCurrentPosition.mockReset();
});

const setup = (value: LocationData | null = null) => {
  const onChange = jest.fn();
  let tree!: renderer.ReactTestRenderer;
  act(() => {
    tree = renderer.create(
      <PaperProvider theme={cafeLightTheme}>
        <LocationSelector value={value} onChange={onChange} />
      </PaperProvider>,
    );
  });
  // Non-GPS switches are synchronous — no permission / geolocation work.
  const setType = (t: string) =>
    act(() => {
      tree.root.findByType(RadioButton.Group).props.onValueChange(t);
    });
  // Selecting GPS kicks off an async permission→fix fetch. Drive it inside an
  // async act so the floating requestGPSLocation() promise chain settles here
  // (no "update not wrapped in act" warnings) before we assert.
  const setTypeAsync = async (t: string) =>
    await act(async () => {
      tree.root.findByType(RadioButton.Group).props.onValueChange(t);
      await Promise.resolve();
      await Promise.resolve();
    });
  // Host-node WarnCallout only (see the note in the denial test below).
  const hintNodes = () =>
    tree.root.findAll(
      n => n.props.testID === 'location-denied-hint' && typeof n.type === 'string',
    );
  const gpsButton = () =>
    tree.root.findAll(n => n.props.testID === 'button-get-gps')[0];
  return {tree, onChange, setType, setTypeAsync, hintNodes, gpsButton};
};

describe('LocationSelector mode-switch semantics', () => {
  it('switching to GPS clears a previously-picked city before a fix lands', async () => {
    permissions().request.mockResolvedValue('denied'); // no fix lands
    const {onChange, setTypeAsync} = setup({
      type: 'city', city: 'Dhaka', country: 'Bangladesh', latitude: 23.8, longitude: 90.4,
    });
    await setTypeAsync('gps');
    expect(onChange).toHaveBeenLastCalledWith({type: 'none'});
  });

  it('switching to city with no city picked reports none (no stale GPS)', () => {
    const {onChange, setType} = setup({type: 'gps', latitude: 1, longitude: 2});
    setType('city');
    expect(onChange).toHaveBeenLastCalledWith({type: 'none'});
  });

  it('anywhere reports {type: none}', () => {
    const {onChange, setType} = setup(null);
    setType('none');
    expect(onChange).toHaveBeenLastCalledWith({type: 'none'});
  });
});

describe('selecting GPS auto-fetches — the button is no longer the first step', () => {
  it('(a) selecting the GPS radio requests permission and fetches a fix (no button press)', async () => {
    permissions().request.mockResolvedValue('granted');
    geo().getCurrentPosition.mockImplementation((success: (p: unknown) => void) =>
      success({coords: {latitude: 12.34, longitude: 56.78}}),
    );
    const {setTypeAsync} = setup(null);
    await setTypeAsync('gps');
    expect(permissions().request).toHaveBeenCalledTimes(1);
    expect(geo().getCurrentPosition).toHaveBeenCalledTimes(1);
  });

  it('still asks for a fix when the person declines Google\'s accuracy dialog (forceRequestLocation)', async () => {
    permissions().request.mockResolvedValue('granted');
    geo().getCurrentPosition.mockImplementation((success: (p: unknown) => void) =>
      success({coords: {latitude: 12.34, longitude: 56.78}}),
    );
    const {setTypeAsync} = setup(null);
    await setTypeAsync('gps');
    expect(geo().getCurrentPosition.mock.calls[0][2].forceRequestLocation).toBe(true);
  });

  it('(c) a granted fix calls onChange exactly once with the gps coordinates', async () => {
    permissions().request.mockResolvedValue('granted');
    geo().getCurrentPosition.mockImplementation((success: (p: unknown) => void) =>
      success({coords: {latitude: 12.34, longitude: 56.78}}),
    );
    const {onChange, setTypeAsync} = setup(null);
    await setTypeAsync('gps');
    const gpsCalls = onChange.mock.calls.filter(
      ([loc]: [LocationData]) => loc.type === 'gps',
    );
    expect(gpsCalls).toEqual([[{type: 'gps', latitude: 12.34, longitude: 56.78}]]);
  });

  it('(b) a denial shows the hint, does not crash, and never emits partial/stale gps coords', async () => {
    permissions().request.mockResolvedValue('denied');
    const {onChange, setTypeAsync, hintNodes} = setup({
      type: 'city', city: 'Dhaka', country: 'Bangladesh', latitude: 23.8, longitude: 90.4,
    });
    await setTypeAsync('gps');
    // react-test-renderer's findAll defaults to {deep:true}, and RN's `View` is
    // a forwardRef composite wrapping a host node, so a single rendered
    // WarnCallout matches multiple layers for the same testID. Filter to the
    // host node so this asserts "exactly one hint is on screen".
    expect(hintNodes().length).toBe(1);
    // No gps-typed emission ever (no stale/partial coords leaked to the parent);
    // the effective location is coherently {type:'none'}.
    expect(onChange.mock.calls.every(([loc]: [LocationData]) => loc.type !== 'gps')).toBe(true);
    expect(onChange).toHaveBeenLastCalledWith({type: 'none'});
  });

  it('(d) a second select while a fetch is in flight does not double-fire the request', async () => {
    // Hold the permission request open across the second select so loadingGPS
    // stays true; resolve it afterwards so no promise dangles past the test.
    let resolveReq: (v: string) => void = () => {};
    permissions().request.mockReturnValue(
      new Promise<string>(r => {
        resolveReq = r;
      }),
    );
    const {setTypeAsync} = setup(null);
    await setTypeAsync('gps'); // starts the fetch, loadingGPS → true
    await setTypeAsync('gps'); // guarded — must not fire a concurrent request
    expect(permissions().request).toHaveBeenCalledTimes(1);
    await act(async () => {
      resolveReq('denied');
      await Promise.resolve();
    });
  });

  it('(e) a late GPS fix does not stomp a City switch made mid-acquisition', async () => {
    // Permission granted so getCurrentPosition is reached, but hold its success
    // callback open so the fix lands AFTER the user switches away from GPS.
    permissions().request.mockResolvedValue('granted');
    let fireFix: (p: unknown) => void = () => {};
    geo().getCurrentPosition.mockImplementation((success: (p: unknown) => void) => {
      fireFix = success;
    });
    const {tree, onChange, setType, setTypeAsync} = setup(null);
    await setTypeAsync('gps'); // fetch in flight, success held open
    setType('city'); // user changes their mind mid-acquisition
    await act(async () => {
      fireFix({coords: {latitude: 12.34, longitude: 56.78}}); // the late fix lands
      await Promise.resolve();
    });
    // The stale fix is discarded: no gps-typed emission ever reaches the parent...
    expect(
      onChange.mock.calls.every(([loc]: [LocationData]) => loc.type !== 'gps'),
    ).toBe(true);
    // ...and the selector still shows the user's City choice.
    expect(tree.root.findByType(RadioButton.Group).props.value).toBe('city');
  });

  it('the button remains a retry after a denial and re-requests permission on press', async () => {
    permissions().request.mockResolvedValue('denied');
    const {setTypeAsync, gpsButton} = setup(null);
    await setTypeAsync('gps'); // auto-fetch fails → hint + retry button shown
    expect(gpsButton()).toBeTruthy();
    await act(async () => {
      await gpsButton().props.onPress();
      await Promise.resolve();
    });
    expect(permissions().request).toHaveBeenCalledTimes(2);
  });
});

// The component once asked for Android's permission on every platform; on iOS that
// permission does not exist, so the request could never be granted there.
describe('asks for the location permission of the platform it runs on', () => {
  const original = Platform.OS;
  const runOn = (os: string) =>
    Object.defineProperty(Platform, 'OS', {get: () => os, configurable: true});
  afterEach(() => runOn(original));

  it('requests "when in use" on iOS', async () => {
    runOn('ios');
    permissions().request.mockResolvedValue('granted');
    const {setTypeAsync} = setup(null);
    await setTypeAsync('gps');
    expect(permissions().request).toHaveBeenCalledWith('ios-when-in-use');
  });

  it('requests fine location on Android', async () => {
    runOn('android');
    permissions().request.mockResolvedValue('granted');
    const {setTypeAsync} = setup(null);
    await setTypeAsync('gps');
    expect(permissions().request).toHaveBeenCalledWith('fine');
  });
});

it('discards a simulated fix, allows Anywhere and accepts a subsequent device reading', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  permissions().request.mockResolvedValue('granted');
  geo().getCurrentPosition
    .mockImplementationOnce((ok: Function) => ok({mocked: true, coords: {latitude: 1, longitude: 2}}))
    .mockImplementationOnce((ok: Function) => ok({mocked: false, coords: {latitude: 3, longitude: 4}}));
  const {onChange, setTypeAsync, setType, hintNodes} = setup();
  try {
    await setTypeAsync('gps');
    expect(onChange).not.toHaveBeenCalledWith(expect.objectContaining({type: 'gps'}));
    expect(hintNodes()).toHaveLength(1);
    expect(alert).toHaveBeenCalledWith('Simulated location', expect.stringContaining('Anywhere'));
    setType('none');
    expect(onChange).toHaveBeenLastCalledWith({type: 'none'});
    await setTypeAsync('gps');
    expect(onChange).toHaveBeenLastCalledWith({type: 'gps', latitude: 3, longitude: 4});
  } finally {
    alert.mockRestore();
  }
});
