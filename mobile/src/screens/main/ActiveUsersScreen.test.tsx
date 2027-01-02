import React from 'react';
import renderer, {act} from 'react-test-renderer';
import {AppState, RefreshControl} from 'react-native';
import {PaperProvider} from 'react-native-paper';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {cafeLightTheme} from '@/theme/cafeQuotidien';
import apiClient from '@services/apiClient';

jest.mock('@services/apiClient', () => ({__esModule: true, default: {get: jest.fn(), post: jest.fn()}}));
jest.mock('@services/analytics', () => ({
  trackScreenView: jest.fn(), trackDiscoveryAction: jest.fn(), trackUserIgnored: jest.fn(),
  trackUserReported: jest.fn(), trackFilterApplied: jest.fn(),
}));
jest.mock('@services/duelApi', () => ({duelApi: {create: jest.fn()}}));
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({navigate: jest.fn()}),
  useFocusEffect: (effect: () => void) => require('react').useEffect(effect, [effect]),
}));
let mockConnected = true;
jest.mock('@contexts/WebSocketContext', () => ({useWebSocket: () => ({isConnected: mockConnected})}));
jest.mock('@contexts/UserContext', () => ({useUser: () => ({user: {id: 'me', username: 'me', interests: []}})}));
jest.mock('@components/EmailVerificationBanner', () => ({EmailVerificationBanner: () => null}));
jest.mock('@components/FilterSheet', () => ({FilterSheet: () => null}));
jest.mock('@components/UserReportDialog', () => ({UserReportDialog: () => null}));
const mockSheet: {props: any} = {props: null};
jest.mock('@components/UserActionsMenu', () => ({
  UserActionsMenu: (props: any) => {
    mockSheet.props = props;
    return null;
  },
}));
const mockStatus = jest.fn();
jest.mock('@services/friendsApi', () => ({
  friendStatusQuery: (id: string) => ({queryKey: ['friend-status', id], queryFn: () => mockStatus(id)}),
}));
jest.mock('@components/RemoveFriendDialog', () => ({RemoveFriendDialog: () => null}));
jest.mock('@components/AddFriend', () => ({AddFriend: () => null}));
jest.mock('@components/BadgeChip', () => ({BadgeChip: () => null}));
jest.mock('@components/ClickableStarRating', () => ({ClickableStarRating: () => null}));

import {ActiveUsersScreen} from './ActiveUsersScreen';
import {RemoveFriendDialog} from '@components/RemoveFriendDialog';
import {UserCard} from '@components/UserCard';

const get = apiClient.get as jest.Mock;
const user = (username: string, values = {}) => ({id: username, username, interests: [], section: 'nearby', distanceBand: null, ...values});
const bots = [user('TriviaBot'), user('SupportBot')];
const page = (n: number, hasNext: boolean, users: unknown[]) => ({users, pagination: {page: n, hasNext}});

let tree: renderer.ReactTestRenderer;
let client: QueryClient;
const settle = () => act(async () => { await new Promise<void>(resolve => setTimeout(() => resolve(), 20)); });
const screen = () => (
  <QueryClientProvider client={client}>
    <PaperProvider theme={cafeLightTheme}><ActiveUsersScreen /></PaperProvider>
  </QueryClientProvider>
);
async function open() {
  client = new QueryClient({defaultOptions: {queries: {retry: false, gcTime: Infinity}}});
  await act(async () => {
    tree = renderer.create(screen());
  });
  await settle();
}
let appState: (state: string) => void;
const connection = async (up: boolean) => {
  mockConnected = up;
  await act(async () => { tree.update(screen()); });
  await settle();
};
const pullToRefresh = async () => {
  await act(async () => { tree.root.findByType(RefreshControl).props.onRefresh(); });
  await settle();
};
const texts = () => tree.root
  .findAll(node => typeof node.type === 'string' && typeof node.props.children === 'string')
  .map(node => node.props.children as string);
const press = async (label: string) => {
  const button = tree.root.findAll(node => typeof node.props.onPress === 'function' && node.props.children === label)[0];
  await act(async () => { button.props.onPress(); });
  await settle();
};

beforeEach(() => {
  get.mockReset();
  mockConnected = true;
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, handler) => {
    appState = handler as (state: string) => void;
    return {remove: jest.fn()} as any;
  });
});
afterEach(() => {
  act(() => tree.unmount());
  client.clear();
});

it('shows people around under their own heading, with a range and never a number', async () => {
  get.mockResolvedValue(page(1, false, [...bots, user('CozyOtter21', {distanceBand: 'under10', distance: 10}),
    user('SilverWren63', {section: 'around', distanceBand: 'over100', distance: null}), user('NovaPanda35', {section: 'around'})]));
  await open();
  const shown = texts();
  expect(shown.indexOf('ALSO AROUND')).toBeGreaterThan(shown.indexOf('CozyOtter21'));
  expect(shown.indexOf('ALSO AROUND')).toBeLessThan(shown.indexOf('SilverWren63'));
  expect(shown).toEqual(expect.arrayContaining(['under 10 km', 'over 100 km', 'People from near and far']));
  expect(shown.join('|')).not.toMatch(/Location not set|km away|No one nearby|Load more/);
});

it('says when nobody is near, and when nobody is there at all', async () => {
  get.mockResolvedValue(page(1, false, [...bots, user('SilverWren63', {section: 'around'})]));
  await open();
  expect(texts()).toContain('No one nearby right now.');
  act(() => tree.unmount());
  get.mockResolvedValue(page(1, false, bots));
  await open();
  expect(texts()).toContain('Quiet in here.');
  expect(texts()).not.toContain('ALSO AROUND');
});

it('keeps the list when Load more fails, and the retry adds the next page', async () => {
  get.mockResolvedValueOnce(page(1, true, [...bots, user('CozyOtter21')]));
  await open();
  get.mockRejectedValueOnce(new Error('offline'));
  await press('Load more');
  expect(texts()).toEqual(expect.arrayContaining(['CozyOtter21', 'Couldn’t load more people.', 'Try again']));
  get.mockResolvedValueOnce(page(2, false, [user('CozyOtter21'), user('MintHeron07')]));
  await press('Try again');
  expect(get).toHaveBeenLastCalledWith('/api/users/active?page=2');
  const shown = texts();
  expect(shown).toContain('MintHeron07');
  expect(shown.filter(text => text === 'CozyOtter21')).toHaveLength(1);
  expect(shown.join('|')).not.toMatch(/Load more|Try again/);
});

// Found 2027-01-02: opened without a connection, the tab kept its error page
// after the connection was back, until Retry was tapped or the app restarted.
describe('after being offline', () => {
  const offline = new Error('Network request failed');

  it('loads by itself once the connection is back', async () => {
    mockConnected = false;
    get.mockRejectedValueOnce(offline);
    await open();
    expect(texts()).toContain('Error Loading Users');
    get.mockResolvedValue(page(1, false, [...bots, user('CozyOtter21')]));
    await connection(true);
    expect(texts()).toContain('CozyOtter21');
    expect(texts()).not.toContain('Error Loading Users');
  });

  it('asks once per event: a server that keeps refusing is not asked again and again', async () => {
    mockConnected = false;
    get.mockRejectedValue(offline);
    await open();
    await connection(true);
    await settle();
    expect(get).toHaveBeenCalledTimes(2);
  });

  it('sends one request when the app and the connection come back together', async () => {
    mockConnected = false;
    get.mockRejectedValueOnce(offline);
    await open();
    get.mockResolvedValue(page(1, false, bots));
    mockConnected = true;
    await act(async () => {
      appState('background');
      appState('active');
      tree.update(screen());
    });
    await settle();
    expect(get).toHaveBeenCalledTimes(2);
  });

  it('keeps the people already shown when a refresh fails, and catches up when back', async () => {
    get.mockResolvedValueOnce(page(1, false, [...bots, user('CozyOtter21')]));
    await open();
    await connection(false);
    get.mockRejectedValueOnce(offline);
    await pullToRefresh();
    expect(texts()).toContain('CozyOtter21');
    expect(texts()).not.toContain('Error Loading Users');
    get.mockResolvedValueOnce(page(1, false, [...bots, user('MintHeron07')]));
    await connection(true);
    expect(texts()).toContain('MintHeron07');
  });

  it('does not reload the list because only "Load more" had failed', async () => {
    get.mockResolvedValueOnce(page(1, true, [...bots, user('CozyOtter21')]));
    await open();
    await connection(false);
    get.mockRejectedValueOnce(offline);
    await press('Load more');
    await connection(true);
    expect(get).toHaveBeenCalledTimes(2);
    expect(texts()).toEqual(expect.arrayContaining(['CozyOtter21', 'Try again']));
  });

  const slow = () => {
    let fail!: () => Promise<void>;
    get.mockImplementationOnce(() => new Promise((_resolve, reject) => {
      fail = async () => {
        await act(async () => { reject(offline); });
        await settle();
      };
    }));
    return () => fail();
  };

  it('loads when the connection came back before the first load had failed', async () => {
    mockConnected = false;
    const fail = slow();
    await open();
    await connection(true);
    expect(get).toHaveBeenCalledTimes(1);
    get.mockResolvedValueOnce(page(1, false, [...bots, user('CozyOtter21')]));
    await fail();
    expect(get).toHaveBeenCalledTimes(2);
    expect(texts()).toContain('CozyOtter21');
  });

  it('loads when the app came back before the connection did', async () => {
    mockConnected = false;
    get.mockRejectedValueOnce(offline);
    await open();
    const fail = slow();
    await act(async () => { appState('background'); appState('active'); });
    await settle();
    await connection(true);
    get.mockResolvedValueOnce(page(1, false, [...bots, user('CozyOtter21')]));
    await fail();
    expect(get).toHaveBeenCalledTimes(3);
    expect(texts()).toContain('CozyOtter21');
  });

  it('does not reload the list when "Load more" fails after the connection came back', async () => {
    get.mockResolvedValueOnce(page(1, true, [...bots, user('CozyOtter21')]));
    await open();
    await connection(false);
    const fail = slow();
    await press('Load more');
    await connection(true);
    await fail();
    expect(get).toHaveBeenCalledTimes(2);
    expect(texts()).toEqual(expect.arrayContaining(['CozyOtter21', 'Try again']));
  });
});

it.each(['friends', 'none', 'pending_in'])('the sheet offers "Remove friend" to friends only (%s)', async status => {
  mockStatus.mockResolvedValue({status});
  get.mockResolvedValue(page(1, false, [...bots, user('CozyOtter21')]));
  await open();
  const card = tree.root.findAllByType(UserCard).find(node => node.props.user.username === 'CozyOtter21')!;
  await act(async () => card.props.onPress());
  await settle();
  if (status !== 'friends') {
    expect(mockSheet.props.onRemoveFriend).toBeUndefined();
    return;
  }
  await act(async () => mockSheet.props.onRemoveFriend());
  expect(tree.root.findByType(RemoveFriendDialog).props).toMatchObject({userId: 'CozyOtter21', username: 'CozyOtter21'});
});
