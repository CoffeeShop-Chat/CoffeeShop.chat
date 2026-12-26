import React from 'react';
import {Alert} from 'react-native';
import renderer, {act} from 'react-test-renderer';
import {PaperProvider} from 'react-native-paper';
import {cafeLightTheme} from '../../theme/cafeQuotidien';

const mockCreate = jest.fn();
const mockSetUser = jest.fn();
let mockAppActive = true;
const mockClearPolicyCache = jest.fn();
const mockNavigation = {navigate: jest.fn(), popTo: jest.fn(), reset: jest.fn(), goBack: jest.fn()};
let mockUserData: object | undefined;

jest.mock('@services/authApi', () => ({authApi: {createAnonymousUser: (...a: unknown[]) => mockCreate(...a)}}));
jest.mock('@services/joinApi', () => ({joinApi: {clearPolicyCache: () => mockClearPolicyCache()}}));
jest.mock('@contexts/UserContext', () => ({useUser: () => ({setUser: (...a: unknown[]) => mockSetUser(...a)})}));
const mockGetToken = jest.fn();
jest.mock('@components/HumanCheck', () => {
  const {HumanCheckError} = jest.requireActual('../../utils/humanCheck');
  return {HumanCheckError, useHumanCheck: () => ({getToken: mockGetToken, element: null})};
});
jest.mock('@components/TablesFullNotice', () => ({TablesFullNotice: () => null}));
jest.mock('@/hooks/useAppActive', () => ({useAppActive: () => mockAppActive}));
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
  mockGetToken.mockReset();
  mockSetUser.mockReset();
  mockAppActive = true;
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

describe('LocationScreen — refused because every place is taken, or by the network limit', () => {
  const busy = (retryAfterSeconds?: number) =>
    Object.assign(new Error('503: All tables are occupied. Please try again in a minute.'), {
      status: 503, code: 'SIGNUP_BUSY', retryAfterSeconds,
    });
  const networkLimit = () =>
    Object.assign(new Error('429: Too many accounts created from this IP, please try again later.'), {
      status: 429, code: 'SIGNUP_NETWORK_LIMIT',
    });

  let tree: renderer.ReactTestRenderer;
  let alertSpy: jest.SpyInstance;
  const element = () => (
    <PaperProvider theme={cafeLightTheme}>
      <LocationScreen />
    </PaperProvider>
  );
  const node = (id: string) => tree.root.findAll(n => n.props.testID === id);
  const button = (id: string) =>
    tree.root.findAll(n => n.props.testID === id && typeof n.props.onPress === 'function')[0];
  const strings = (n: renderer.ReactTestInstance | string): string =>
    typeof n === 'string' ? n : n.children.map(strings).join('');
  const label = (id: string) => (node(id)[0] ? strings(node(id)[0]) : null);
  const press = async (id: string) => {
    await act(async () => {
      await button(id).props.onPress();
    });
  };
  /** Press without waiting for the request it starts to be answered. */
  const tap = async (id: string) => {
    await act(async () => {
      button(id).props.onPress();
    });
  };
  const seconds = async (n: number) => {
    for (let i = 0; i < n; i++) {
      await act(async () => {
        jest.advanceTimersByTime(1000);
      });
    }
  };
  /** Mount the screen and press "Start brewing"; the first answer is `first`. */
  const start = async (first: Error | object) => {
    mockUserData = base;
    if (first instanceof Error) {
      mockCreate.mockRejectedValueOnce(first);
    } else {
      mockCreate.mockResolvedValueOnce(first);
    }
    await act(async () => {
      tree = renderer.create(element());
    });
    await press('button-create-account');
  };

  beforeEach(() => {
    jest.useFakeTimers();
    alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  });

  afterEach(async () => {
    await act(async () => {
      tree.unmount();
    });
    jest.useRealTimers();
  });

  it('keeps the answers, counts down and tries again with the same request', async () => {
    mockCreate.mockRejectedValue(busy(60));
    await start(busy(60));

    expect(node('signup-hold-full').length).toBeGreaterThan(0);
    expect(label('row-choice-kept')).toContain('No Location (Browse All)');
    expect(label('row-choice-kept')).toContain('KEPT');
    expect(label('text-hold-status')).toBe('Trying again in 1:00');
    expect(button('button-create-account')).toBeUndefined();
    expect(alertSpy).not.toHaveBeenCalled();

    await seconds(18);
    expect(label('text-hold-status')).toBe('Trying again in 0:42');
    expect(mockCreate).toHaveBeenCalledTimes(1);

    await seconds(42);
    expect(mockCreate).toHaveBeenCalledTimes(2);
    expect(mockCreate.mock.calls[1][0]).toEqual(mockCreate.mock.calls[0][0]);
    expect(mockCreate.mock.calls[0][0]).toMatchObject(base);
    expect(label('text-hold-still-full')).toBe('Still full. Tried 2 times so far.');
    expect(label('text-hold-status')).toBe('Trying again in 1:00');
  });

  it('shows the try in flight and sends only one request at a time', async () => {
    await start(busy(60));
    let answer!: (reason: Error) => void;
    mockCreate.mockImplementationOnce(() => new Promise((_resolve, reject) => { answer = reject; }));

    await tap('button-try-now');
    expect(mockCreate).toHaveBeenCalledTimes(2);
    expect(label('text-hold-status')).toBe('Looking for a seat…');

    // A second press, and a whole countdown's worth of time, change nothing while it is in flight.
    await tap('button-try-now');
    await seconds(120);
    expect(mockCreate).toHaveBeenCalledTimes(2);

    await act(async () => {
      answer(busy(60));
    });
    expect(label('text-hold-still-full')).toBe('Still full. Tried 2 times so far.');
    expect(label('text-hold-status')).toBe('Trying again in 1:00');
  });

  it('uses the wait the server asked for', async () => {
    mockCreate.mockRejectedValue(busy(5));
    await start(busy(5));
    expect(label('text-hold-status')).toBe('Trying again in 0:05');
    await seconds(5);
    expect(mockCreate).toHaveBeenCalledTimes(2);
  });

  it('does not retry from the background, and carries on when the app returns', async () => {
    mockCreate.mockRejectedValue(busy(60));
    await start(busy(60));
    mockAppActive = false;
    await act(async () => {
      tree.update(element());
    });
    await seconds(300);
    expect(mockCreate).toHaveBeenCalledTimes(1);
    expect(label('text-hold-status')).toBe('Trying again in 1:00');

    mockAppActive = true;
    await act(async () => {
      tree.update(element());
    });
    await seconds(60);
    expect(mockCreate).toHaveBeenCalledTimes(2);
  });

  it('signs the person in as soon as a try succeeds, with exactly one request', async () => {
    await start(busy(3));
    mockCreate.mockResolvedValueOnce({id: 'u1', username: 'pat'});
    await seconds(3);
    expect(mockCreate).toHaveBeenCalledTimes(2);
    expect(mockSetUser).toHaveBeenCalledTimes(1);
    expect(mockSetUser).toHaveBeenCalledWith({id: 'u1', username: 'pat'});
    await seconds(30);
    expect(mockCreate).toHaveBeenCalledTimes(2);
  });

  it('opens sign-in for someone who already has an account', async () => {
    await start(busy(60));
    await press('button-have-account');
    expect(mockNavigation.navigate).toHaveBeenCalledWith('Login');
  });

  it('explains the network limit, offers a manual retry and never retries by itself', async () => {
    await start(networkLimit());
    expect(node('signup-hold-network').length).toBeGreaterThan(0);
    const shown = JSON.stringify(tree.toJSON());
    expect(shown).toContain('Your network is full for this hour');
    expect(shown).toContain("This network address has reached this hour's limit. Your details are kept.");
    expect(label('text-hold-status')).toBeNull();
    expect(alertSpy).not.toHaveBeenCalled();

    await seconds(600);
    expect(mockCreate).toHaveBeenCalledTimes(1);

    mockCreate.mockRejectedValueOnce(busy(60));
    await press('button-try-again');
    expect(mockCreate).toHaveBeenCalledTimes(2);
    expect(node('signup-hold-network')).toHaveLength(0);
    expect(label('text-hold-still-full')).toBe('Still full. Tried 2 times so far.');
  });

  it('hands any other failure back to the existing alert and the form', async () => {
    await start(busy(60));
    mockCreate.mockRejectedValueOnce(new Error('500: Failed to create user'));
    await press('button-try-now');
    expect(node('signup-hold-full')).toHaveLength(0);
    expect(button('button-create-account')).toBeDefined();
    expect(alertSpy).toHaveBeenCalledWith('Error', '500: Failed to create user');
  });

  it('keeps an older server\'s uncoded 429 on the existing alert', async () => {
    await start(new Error('429: Too many accounts created from this IP, please try again later.'));
    expect(node('signup-hold-network')).toHaveLength(0);
    expect(alertSpy).toHaveBeenCalledWith('Error', '429: Too many accounts created from this IP, please try again later.');
  });
});

describe('LocationScreen — sign-up check', () => {
  const {HumanCheckError} = jest.requireActual('../../utils/humanCheck');

  it('sends the token with the sign-up', async () => {
    mockGetToken.mockResolvedValue('tok');
    await submit(base, '500: nope');
    expect(mockCreate).toHaveBeenCalledWith(expect.objectContaining({username: 'pat'}), 'tok');
  });

  it('sends nothing when the check fails, and says so', async () => {
    mockGetToken.mockRejectedValue(new HumanCheckError('failed'));
    const spy = await submit(base, 'unused');
    expect(mockCreate).not.toHaveBeenCalled();
    expect(spy.mock.calls[0][0]).toBe("Couldn't check you're a person");
  });

  it('sends nothing and says nothing when the person cancels', async () => {
    mockGetToken.mockRejectedValue(new HumanCheckError('cancelled'));
    const spy = await submit(base, 'unused');
    expect(mockCreate).not.toHaveBeenCalled();
    expect(spy).not.toHaveBeenCalled();
  });
});
