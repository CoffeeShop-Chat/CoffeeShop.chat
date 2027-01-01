import React from 'react';
import renderer, {act} from 'react-test-renderer';
import {RefreshControl} from 'react-native';
import {PaperProvider} from 'react-native-paper';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {cafeLightTheme} from '@/theme/cafeQuotidien';
import apiClient from '@services/apiClient';

jest.mock('@services/apiClient', () => ({__esModule: true, default: {get: jest.fn()}}));
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({navigate: jest.fn()}),
  useFocusEffect: (effect: () => void) => require('react').useEffect(effect, [effect]),
}));
let mockUser: {id: string; username: string} | null;
jest.mock('@contexts/UserContext', () => ({useUser: () => ({user: mockUser})}));
let mockConnected: boolean;
jest.mock('@contexts/WebSocketContext', () => ({useWebSocket: () => ({isConnected: mockConnected})}));
jest.mock('@components/EmailVerificationBanner', () => ({EmailVerificationBanner: () => null}));
jest.mock('@components/BadgeProgress', () => ({BadgeProgress: () => null}));
jest.mock('@components/ProfileSection', () => ({ProfileSection: () => null}));
jest.mock('@components/ProfileHeader', () => ({
  ProfileHeader: ({user}: {user: {bio: string}}) => {
    const {Text} = require('react-native');
    return <Text>{user.bio}</Text>;
  },
}));

import {ProfileScreen} from './ProfileScreen';

const get = apiClient.get as jest.Mock;
const offline = new Error('Network request failed');
const profile = (bio: string) => ({id: 'me', username: 'CozyOtter21', interests: [], bio});

let tree: renderer.ReactTestRenderer;
let client: QueryClient;
const screen = () => (
  <QueryClientProvider client={client}>
    <PaperProvider theme={cafeLightTheme}><ProfileScreen /></PaperProvider>
  </QueryClientProvider>
);
const settle = () => act(async () => { await new Promise<void>(resolve => setTimeout(() => resolve(), 20)); });
const open = async () => {
  await act(async () => { tree = renderer.create(screen()); });
  await settle();
};
const redraw = async () => {
  await act(async () => { tree.update(screen()); });
  await settle();
};
const texts = () => tree.root
  .findAll(node => typeof node.type === 'string' && typeof node.props.children === 'string')
  .map(node => node.props.children as string);

beforeEach(() => {
  get.mockReset();
  mockUser = {id: 'me', username: 'CozyOtter21'};
  mockConnected = true;
  // The app's own settings (services/queryClient.ts): nothing is ever stale.
  client = new QueryClient({defaultOptions: {queries: {retry: false, staleTime: Infinity, gcTime: Infinity}}});
});
afterEach(() => {
  act(() => tree.unmount());
  client.clear();
});

// Seen on a Pixel on 2027-01-01: after hours without Wi-Fi the tab kept "Error
// loading profile" although the phone was online again.
it('loads by itself once the connection is back', async () => {
  mockConnected = false;
  get.mockRejectedValueOnce(offline);
  await open();
  expect(texts()).toContain('Error loading profile');
  get.mockResolvedValue(profile('Tea over coffee'));
  mockConnected = true;
  await redraw();
  expect(texts()).toContain('Tea over coffee');
  expect(texts()).not.toContain('Error loading profile');
});

it('keeps the profile on screen when a refresh fails, and catches up when back', async () => {
  get.mockResolvedValueOnce(profile('Tea over coffee'));
  await open();
  mockConnected = false;
  await redraw();
  get.mockRejectedValueOnce(offline);
  await act(async () => { tree.root.findByType(RefreshControl).props.onRefresh(); });
  await settle();
  expect(texts()).toContain('Tea over coffee');
  expect(texts()).not.toContain('Error loading profile');
  get.mockResolvedValueOnce(profile('Coffee after all'));
  mockConnected = true;
  await redraw();
  expect(texts()).toContain('Coffee after all');
});

it('asks for nothing once nobody is signed in', async () => {
  mockConnected = false;
  get.mockRejectedValue(offline);
  await open();
  mockUser = null;
  mockConnected = true;
  await redraw();
  expect(get).toHaveBeenCalledTimes(1);
});

it('loads when the connection came back before the first load had failed', async () => {
  mockConnected = false;
  let fail!: (error: Error) => void;
  get.mockImplementationOnce(() => new Promise((_resolve, reject) => { fail = reject; }));
  await open();
  mockConnected = true;
  await redraw();
  get.mockResolvedValueOnce(profile('Tea over coffee'));
  await act(async () => { fail(offline); });
  await settle();
  expect(get).toHaveBeenCalledTimes(2);
  expect(texts()).toContain('Tea over coffee');
});
