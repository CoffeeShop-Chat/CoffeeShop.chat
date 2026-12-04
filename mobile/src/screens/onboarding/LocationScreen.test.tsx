import React from 'react';
import {Alert} from 'react-native';
import renderer, {act} from 'react-test-renderer';
import {PaperProvider} from 'react-native-paper';
import {cafeLightTheme} from '../../theme/cafeQuotidien';

const mockCreate = jest.fn();
const mockClearPolicyCache = jest.fn();
const mockNavigation = {navigate: jest.fn(), popTo: jest.fn(), reset: jest.fn(), goBack: jest.fn()};
let mockUserData: object | undefined;

jest.mock('@services/authApi', () => ({authApi: {createAnonymousUser: (...a: unknown[]) => mockCreate(...a)}}));
jest.mock('@services/joinApi', () => ({joinApi: {clearPolicyCache: () => mockClearPolicyCache()}}));
jest.mock('@contexts/UserContext', () => ({useUser: () => ({setUser: jest.fn()})}));
jest.mock('@components/LocationSelector', () => ({__esModule: true, default: () => null}));
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => mockNavigation,
  useRoute: () => ({params: {userData: mockUserData}}),
}));

import {LocationScreen} from './LocationScreen';

const base = {username: 'pat', interests: ['Music'], ageAttested: true};

const submit = async (userData: object, rejection: string) => {
  mockUserData = userData;
  mockCreate.mockRejectedValue(new Error(rejection));
  const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  let tree!: renderer.ReactTestRenderer;
  await act(async () => {
    tree = renderer.create(
      <PaperProvider theme={cafeLightTheme}>
        <LocationScreen />
      </PaperProvider>,
    );
  });
  const btn = tree.root.findAll(n => n.props.testID === 'button-create-account' && typeof n.props.onPress === 'function')[0];
  await act(async () => {
    await btn.props.onPress();
  });
  return alertSpy;
};

beforeEach(() => {
  jest.restoreAllMocks();
  mockCreate.mockReset();
  mockClearPolicyCache.mockReset();
  Object.values(mockNavigation).forEach(f => f.mockReset());
});

describe('LocationScreen — refusal alert comes from the server answer', () => {
  it('code refusal -> "Invite code no longer valid", even with no code held', async () => {
    const spy = await submit(base, '403: A valid invite code is required.');
    expect(spy.mock.calls[0][0]).toBe('Invite code no longer valid');
    expect(spy.mock.calls[0][1]).toBe('That invite code has already been used or revoked. Please enter a different code.');
  });
  it('nearby refusal -> venue wording', async () => {
    const spy = await submit({...base, joinLatitude: 1, joinLongitude: 2}, '403: You need to be near the venue to join this server.');
    expect(spy.mock.calls[0][0]).toBe("Couldn't confirm you can join");
    expect(spy.mock.calls[0][1]).toBe("We couldn't confirm you are near the venue. Please check your location again.");
  });
  it('OK clears the cached rule and restarts from the welcome screen', async () => {
    const spy = await submit(base, '403: A valid invite code is required.');
    const buttons = spy.mock.calls[0][2] as {onPress: () => void}[];
    buttons[0].onPress();
    expect(mockClearPolicyCache).toHaveBeenCalledTimes(1);
    expect(mockNavigation.reset).toHaveBeenCalledWith({
      index: 1,
      routes: [{name: 'Onboarding'}, {name: 'Invite'}],
    });
  });
});

describe('LocationScreen — username collision keeps the pass', () => {
  const pressOk = (spy: jest.SpyInstance) => (spy.mock.calls[0][2] as {onPress: () => void}[])[0].onPress();

  it('409 with a code: returns to Landing and hands the code back', async () => {
    const spy = await submit({...base, inviteCode: 'ABCD-1234'}, '409: Username already taken');
    expect(spy.mock.calls[0][0]).toBe('Username taken');
    expect(spy.mock.calls[0][1]).toBe('That username was just taken — go back and generate a new one.');
    pressOk(spy);
    expect(mockNavigation.popTo).toHaveBeenCalledWith('Landing', {
      inviteCode: 'ABCD-1234',
      joinLatitude: undefined,
      joinLongitude: undefined,
    });
    expect(mockNavigation.navigate).not.toHaveBeenCalled();
  });

  it('409 with a proof position: returns to Landing and hands the position back', async () => {
    const spy = await submit({...base, joinLatitude: 23.8133, joinLongitude: 90.4125}, '409: Username already taken');
    pressOk(spy);
    expect(mockNavigation.popTo).toHaveBeenCalledWith('Landing', {
      inviteCode: undefined,
      joinLatitude: 23.8133,
      joinLongitude: 90.4125,
    });
  });
});

// The screen test above can only see WHAT is dispatched. This pins what the installed
// router DOES with it: popTo without params wipes the target route's params (the bug
// the first fix attempt shipped); popTo with the pass keeps it.
describe('React Navigation popTo semantics the 409 recovery relies on', () => {
  const {StackRouter, StackActions} = jest.requireActual('@react-navigation/routers');
  const router = StackRouter({});
  const pass = {inviteCode: 'ABCD-1234'};
  const routeNames = ['Onboarding', 'Invite', 'Landing', 'Terms', 'Location'];
  const state = {
    stale: false as const,
    type: 'stack',
    key: 'stack-1',
    index: 4,
    routeNames,
    preloadedRoutes: [],
    routes: [
      {key: 'o', name: 'Onboarding'},
      {key: 'i', name: 'Invite'},
      {key: 'l', name: 'Landing', params: pass},
      {key: 't', name: 'Terms'},
      {key: 'c', name: 'Location'},
    ],
  };
  const options = {routeNames, routeParamList: {}, routeGetIdList: {}};
  const landingAfter = (action: unknown) => {
    const next = router.getStateForAction(state, action, options);
    return {top: next.routes[next.index].name, params: next.routes[next.index].params, depth: next.routes.length};
  };

  it('popTo("Landing") alone returns to the existing route but DROPS its params', () => {
    expect(landingAfter(StackActions.popTo('Landing'))).toEqual({top: 'Landing', params: undefined, depth: 3});
  });
  it('popTo("Landing", pass) returns to the existing route WITH the pass', () => {
    expect(landingAfter(StackActions.popTo('Landing', pass))).toEqual({top: 'Landing', params: pass, depth: 3});
  });
});
