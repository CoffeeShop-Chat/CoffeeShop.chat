import React from 'react';
import renderer, {act} from 'react-test-renderer';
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
jest.mock('@react-navigation/native', () => ({useNavigation: () => ({navigate: jest.fn()})}));
jest.mock('@contexts/UserContext', () => ({useUser: () => ({user: {id: 'me', username: 'me', interests: []}})}));
jest.mock('@components/EmailVerificationBanner', () => ({EmailVerificationBanner: () => null}));
jest.mock('@components/FilterSheet', () => ({FilterSheet: () => null}));
jest.mock('@components/UserReportDialog', () => ({UserReportDialog: () => null}));
jest.mock('@components/UserActionsMenu', () => ({UserActionsMenu: () => null}));
jest.mock('@components/AddFriend', () => ({AddFriend: () => null}));
jest.mock('@components/BadgeChip', () => ({BadgeChip: () => null}));
jest.mock('@components/ClickableStarRating', () => ({ClickableStarRating: () => null}));

import {ActiveUsersScreen} from './ActiveUsersScreen';

const get = apiClient.get as jest.Mock;
const user = (username: string, values = {}) => ({id: username, username, interests: [], section: 'nearby', distanceBand: null, ...values});
const bots = [user('TriviaBot'), user('SupportBot')];
const page = (n: number, hasNext: boolean, users: unknown[]) => ({users, pagination: {page: n, hasNext}});

let tree: renderer.ReactTestRenderer;
let client: QueryClient;
const settle = () => act(async () => { await new Promise<void>(resolve => setTimeout(() => resolve(), 20)); });
async function open() {
  client = new QueryClient({defaultOptions: {queries: {retry: false, gcTime: Infinity}}});
  await act(async () => {
    tree = renderer.create(
      <QueryClientProvider client={client}>
        <PaperProvider theme={cafeLightTheme}><ActiveUsersScreen /></PaperProvider>
      </QueryClientProvider>,
    );
  });
  await settle();
}
const texts = () => tree.root
  .findAll(node => typeof node.type === 'string' && typeof node.props.children === 'string')
  .map(node => node.props.children as string);
const press = async (label: string) => {
  const button = tree.root.findAll(node => typeof node.props.onPress === 'function' && node.props.children === label)[0];
  await act(async () => { button.props.onPress(); });
  await settle();
};

beforeEach(() => get.mockReset());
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
