import React from 'react';
import renderer, {act} from 'react-test-renderer';
import {PaperProvider} from 'react-native-paper';
import {cafeLightTheme} from '../../theme/cafeQuotidien';

const mockPrivacy = {allowNewDms: true};
const mockUpdate = jest.fn();
const mockPut = jest.fn();
const mockNavigation = {navigate: jest.fn(), goBack: jest.fn(), setParams: jest.fn()};
let mockServer = 'https://coffeeshop.chat';
let mockNotifications: Record<string, unknown>;

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => mockNavigation,
  useRoute: () => ({params: undefined}),
}));
jest.mock('@contexts/UserContext', () => ({
  useUser: () => ({user: {id: 'u1', username: 'tester', interests: []}, setUser: jest.fn(), logout: jest.fn()}),
}));
jest.mock('@contexts/NotificationContext', () => ({
  useNotifications: () => mockNotifications,
}));
jest.mock('@contexts/ThemeContext', () => ({
  useThemeContext: () => ({themeMode: 'system', setThemeMode: jest.fn()}),
}));
jest.mock('@contexts/ServerContext', () => ({
  useServer: () => ({server: mockServer, isDefault: true, switchServer: jest.fn()}),
}));
jest.mock('@tanstack/react-query', () => ({
  useQuery: ({queryKey}: {queryKey: string[]}) => ({data: queryKey[0] === 'dmPrivacy' ? mockPrivacy : undefined}),
  useQueryClient: () => ({invalidateQueries: jest.fn(), setQueryData: mockUpdate}),
}));
jest.mock('@services/apiClient', () => ({
  __esModule: true,
  default: {put: (...args: unknown[]) => mockPut(...args), get: jest.fn(), post: jest.fn(), delete: jest.fn(), clearSession: jest.fn()},
}));

import {SettingsScreen} from './SettingsScreen';
import {SettingsOption} from '@components/SettingsOption';

let mounted: renderer.ReactTestRenderer | undefined;
const mount = async () => {
  let tree!: renderer.ReactTestRenderer;
  await act(async () => {
    tree = renderer.create(
      <PaperProvider theme={cafeLightTheme}>
        <SettingsScreen />
      </PaperProvider>,
    );
  });
  mounted = tree;
  return tree;
};
afterEach(async () => {
  if (mounted) {
    await act(async () => mounted!.unmount());
    mounted = undefined;
  }
});
const option = (tree: renderer.ReactTestRenderer, title: string) =>
  tree.root.findAllByType(SettingsOption).find(n => n.props.title === title)!;
const text = (tree: renderer.ReactTestRenderer) => JSON.stringify(tree.toJSON());

beforeEach(() => {
  jest.clearAllMocks();
  mockServer = 'https://coffeeshop.chat';
  mockNotifications = {hasPermission: false, requestPermission: jest.fn(), fcmToken: null, pushAvailable: true};
});

describe('SettingsScreen — Server section', () => {
  it('shows the server the app is on', async () => {
    mockServer = 'https://chat.example.org';
    const tree = await mount();
    expect(text(tree)).toContain('SERVER');
    expect(option(tree, 'Server').props.value).toBe('chat.example.org');
  });

  it('"Switch server" opens Choose a server with the servers already used', async () => {
    const tree = await mount();
    await act(async () => {
      option(tree, 'Switch server').props.onPress();
    });
    expect(mockNavigation.navigate).toHaveBeenCalledWith('ChooseServer', {fromSettings: true});
  });

  it('says that switching does not log the person out (the note on the design)', async () => {
    const tree = await mount();
    expect(text(tree)).toContain(
      'Each server keeps its own sign-in on this phone. Switching does not log you out here.',
    );
  });
});

describe('SettingsScreen — push on this server', () => {
  it('offers the switch where push can work', async () => {
    const tree = await mount();
    expect(option(tree, 'Push Notifications').props.type).toBe('switch');
    expect(text(tree)).not.toContain('Push notifications are not available on this server');
  });

  it('says plainly when push is not available on this server, and offers no switch', async () => {
    mockNotifications = {hasPermission: false, requestPermission: jest.fn(), fcmToken: null, pushAvailable: false};
    const tree = await mount();
    expect(text(tree)).toContain('Push notifications are not available on this server');
    expect(option(tree, 'Push Notifications').props.type).toBeUndefined();
  });
});

it('saves direct message privacy against the current server and user', async () => {
  const tree = await mount();
  const control = option(tree, 'Allow new direct messages');
  expect(control.props.switchValue).toBe(true);
  mockPut.mockResolvedValueOnce({allowNewDms: false});
  await act(async () => control.props.onSwitchChange(false));
  expect(mockPut).toHaveBeenCalledWith('/api/users/me/dm-privacy', {allowNewDms: false});
  expect(mockUpdate).toHaveBeenCalledWith(['dmPrivacy', mockServer, 'u1'], {allowNewDms: false});
});
