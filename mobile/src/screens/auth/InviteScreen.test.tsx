import React from 'react';
import renderer, {act} from 'react-test-renderer';
import {PaperProvider} from 'react-native-paper';
import {cafeLightTheme} from '../../theme/cafeQuotidien';

const mockPolicyCached = jest.fn();
const mockCheckNearby = jest.fn();
const mockGetDevicePosition = jest.fn();
const mockNavigation = {navigate: jest.fn(), replace: jest.fn()};

jest.mock('@services/joinApi', () => {
  class JoinCheckRateLimitError extends Error {}
  return {
    JoinCheckRateLimitError,
    joinApi: {
      policyCached: (...a: unknown[]) => mockPolicyCached(...a),
      checkNearby: (...a: unknown[]) => mockCheckNearby(...a),
    },
  };
});
jest.mock('@services/deviceLocation', () => {
  class DeviceLocationError extends Error {
    problem: string;
    constructor(problem: string) {
      super(problem);
      this.problem = problem;
    }
  }
  return {DeviceLocationError, getDevicePosition: (...a: unknown[]) => mockGetDevicePosition(...a)};
});
jest.mock('@services/inviteApi', () => ({
  InviteRequestRateLimitError: class extends Error {},
  inviteApi: {validate: jest.fn(), request: jest.fn()},
}));
jest.mock('@react-navigation/native', () => ({useNavigation: () => mockNavigation}));

import {InviteScreen} from './InviteScreen';

const cafe = (rule: 'nearby' | 'nearby_or_code') => ({rule, venueName: 'Riverside Café', radiusMeters: 500});

const mounted: renderer.ReactTestRenderer[] = [];
const mount = async (policy: object | null) => {
  mockPolicyCached.mockResolvedValue(policy);
  let tree!: renderer.ReactTestRenderer;
  await act(async () => {
    tree = renderer.create(
      <PaperProvider theme={cafeLightTheme}>
        <InviteScreen />
      </PaperProvider>,
    );
  });
  mounted.push(tree);
  return tree;
};
// Unmount after every test. Paper's TextInput keeps a timer running; left
// mounted, it fires after Jest has torn this file's environment down and the
// resulting error lands in whichever suite the worker runs next — a different
// suite failed at random on most full runs.
afterEach(async () => {
  for (const tree of mounted.splice(0)) {
    await act(async () => tree.unmount());
  }
});
const has = (tree: renderer.ReactTestRenderer, testID: string) =>
  tree.root.findAll(n => n.props.testID === testID).length > 0;
const press = async (tree: renderer.ReactTestRenderer, testID: string) => {
  const node = tree.root.findAll(n => n.props.testID === testID && typeof n.props.onPress === 'function')[0];
  await act(async () => {
    await node.props.onPress();
  });
};
const text = (tree: renderer.ReactTestRenderer) => JSON.stringify(tree.toJSON());

beforeEach(() => {
  mockPolicyCached.mockReset();
  mockCheckNearby.mockReset();
  mockGetDevicePosition.mockReset();
  mockNavigation.navigate.mockReset();
  mockNavigation.replace.mockReset();
});

describe('InviteScreen — what each rule shows', () => {
  it('open: replaces itself with Landing', async () => {
    await mount({rule: 'open', venueName: null, radiusMeters: null});
    expect(mockNavigation.replace).toHaveBeenCalledWith('Landing', {});
  });
  it('code: only the code entry (today’s screen)', async () => {
    const tree = await mount({rule: 'code', venueName: null, radiusMeters: null});
    expect(has(tree, 'input-invite-code')).toBe(true);
    expect(has(tree, 'button-check-location')).toBe(false);
    expect(text(tree)).toContain("You're invited");
  });
  it('nearby: only the location check', async () => {
    const tree = await mount(cafe('nearby'));
    expect(has(tree, 'button-check-location')).toBe(true);
    expect(has(tree, 'input-invite-code')).toBe(false);
    expect(text(tree)).toContain('Join Riverside Café');
  });
  it('nearby_or_code: both', async () => {
    const tree = await mount(cafe('nearby_or_code'));
    expect(has(tree, 'button-check-location')).toBe(true);
    expect(has(tree, 'input-invite-code')).toBe(true);
  });
});

// joinApi.policyCached() resolves null when the rule could not be read. Until
// 2026-12-29 it resolved "code", so an open server showed this screen's code
// entry during any hiccup.
describe('InviteScreen — when the rule cannot be read', () => {
  it('says so and offers another try: no code entry, no location check, no navigation', async () => {
    const tree = await mount(null);
    expect(has(tree, 'join-unavailable')).toBe(true);
    expect(text(tree)).toContain("We couldn't reach the server. Check your connection and try again.");
    expect(has(tree, 'join-retry')).toBe(true);
    expect(has(tree, 'input-invite-code')).toBe(false);
    expect(has(tree, 'button-check-location')).toBe(false);
    expect(text(tree)).not.toMatch(/invit/i);
    expect(mockNavigation.replace).not.toHaveBeenCalled();
    expect(mockNavigation.navigate).not.toHaveBeenCalled();
  });
  it('Try again reads the rule afresh: an open server lets the newcomer straight through', async () => {
    const tree = await mount(null);
    mockPolicyCached.mockResolvedValue({rule: 'open', venueName: null, radiusMeters: null});
    await press(tree, 'join-retry');
    expect(mockPolicyCached).toHaveBeenCalledTimes(2);
    expect(mockNavigation.replace).toHaveBeenCalledWith('Landing', {});
  });
  it('Try again on a server that needs a code shows the code entry', async () => {
    const tree = await mount(null);
    mockPolicyCached.mockResolvedValue({rule: 'code', venueName: null, radiusMeters: null});
    await press(tree, 'join-retry');
    expect(has(tree, 'input-invite-code')).toBe(true);
    expect(has(tree, 'join-unavailable')).toBe(false);
  });
  it('keeps the message when the rule still cannot be read', async () => {
    const tree = await mount(null);
    await press(tree, 'join-retry');
    expect(mockPolicyCached).toHaveBeenCalledTimes(2);
    expect(has(tree, 'join-unavailable')).toBe(true);
    expect(has(tree, 'input-invite-code')).toBe(false);
  });
});

describe('InviteScreen — the location check', () => {
  it('inside the radius: goes to Landing carrying the proof position', async () => {
    const tree = await mount(cafe('nearby'));
    mockGetDevicePosition.mockResolvedValue({latitude: 23.8133, longitude: 90.4125});
    mockCheckNearby.mockResolvedValue(true);
    await press(tree, 'button-check-location');
    expect(mockGetDevicePosition).toHaveBeenCalledWith({maximumAge: 0});
    expect(mockCheckNearby).toHaveBeenCalledWith(23.8133, 90.4125);
    expect(mockNavigation.navigate).toHaveBeenCalledWith('Landing', {joinLatitude: 23.8133, joinLongitude: 90.4125});
  });
  it('outside the radius: stays, explains, and does not navigate', async () => {
    const tree = await mount(cafe('nearby_or_code'));
    mockGetDevicePosition.mockResolvedValue({latitude: 0, longitude: 0});
    mockCheckNearby.mockResolvedValue(false);
    await press(tree, 'button-check-location');
    expect(has(tree, 'callout-nearby')).toBe(true);
    expect(text(tree)).toContain('You need to be within 500 m of Riverside Café to join without a code.');
    expect(mockNavigation.navigate).not.toHaveBeenCalled();
  });
  it('permission refused: says so and never calls the server', async () => {
    const tree = await mount(cafe('nearby'));
    const {DeviceLocationError} = require('@services/deviceLocation');
    mockGetDevicePosition.mockRejectedValue(new DeviceLocationError('denied'));
    await press(tree, 'button-check-location');
    expect(text(tree)).toContain('Allow it in Settings and try again.');
    expect(mockCheckNearby).not.toHaveBeenCalled();
  });
  it('approximate-only permission: asks for precise location and never calls the server', async () => {
    const tree = await mount(cafe('nearby'));
    const {DeviceLocationError} = require('@services/deviceLocation');
    mockGetDevicePosition.mockRejectedValue(new DeviceLocationError('imprecise'));
    await press(tree, 'button-check-location');
    expect(text(tree)).toContain('This check needs your precise location. Tap Check again and allow precise location.');
    expect(mockCheckNearby).not.toHaveBeenCalled();
  });
  it('no fix: shows the unavailable message', async () => {
    const tree = await mount(cafe('nearby'));
    const {DeviceLocationError} = require('@services/deviceLocation');
    mockGetDevicePosition.mockRejectedValue(new DeviceLocationError('unavailable'));
    await press(tree, 'button-check-location');
    expect(text(tree)).toContain("Couldn't get your location. Step outside or try again.");
  });
  it('nearby_or_code: the code button is disabled while the location check runs', async () => {
    const tree = await mount(cafe('nearby_or_code'));
    const input = tree.root.findAll(n => n.props.testID === 'input-invite-code' && typeof n.props.onChangeText === 'function')[0];
    await act(async () => {
      input.props.onChangeText('ABCD-1234');
    });
    const codeBtn = () =>
      tree.root.findAll(n => n.props.testID === 'button-validate-code' && typeof n.props.onPress === 'function')[0];
    expect(codeBtn().props.disabled).toBe(false);
    mockGetDevicePosition.mockReturnValue(new Promise(() => {}));
    const locBtn = tree.root.findAll(n => n.props.testID === 'button-check-location' && typeof n.props.onPress === 'function')[0];
    await act(async () => {
      locBtn.props.onPress();
    });
    expect(codeBtn().props.disabled).toBe(true);
  });
  it('rate-limited and network failures get their own messages', async () => {
    const tree = await mount(cafe('nearby'));
    const {JoinCheckRateLimitError} = require('@services/joinApi');
    mockGetDevicePosition.mockResolvedValue({latitude: 1, longitude: 2});
    mockCheckNearby.mockRejectedValue(new JoinCheckRateLimitError());
    await press(tree, 'button-check-location');
    expect(text(tree)).toContain('Too many attempts. Wait a minute and try again.');
    mockCheckNearby.mockRejectedValue(new Error('500: boom'));
    await press(tree, 'button-check-location');
    expect(text(tree)).toContain("Couldn't check your location. Please try again.");
  });
});
