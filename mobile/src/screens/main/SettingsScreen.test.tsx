import React from 'react';
import {Alert, Linking} from 'react-native';
import renderer, {act} from 'react-test-renderer';
import {PaperProvider} from 'react-native-paper';
import {cafeLightTheme} from '../../theme/cafeQuotidien';

const mockPrivacy = {allowNewDms: true};
const mockOnline = {showOnlineStatus: true};
const mockRefetch = jest.fn();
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
  useQuery: ({queryKey}: {queryKey: string[]}) => ({
    data: queryKey[0] === 'dmPrivacy' ? mockPrivacy : queryKey[0] === 'onlineStatus' ? mockOnline : undefined,
    refetch: mockRefetch,
  }),
  useQueryClient: () => ({invalidateQueries: jest.fn(), cancelQueries: jest.fn(), setQueryData: mockUpdate}),
}));
jest.mock('@services/apiClient', () => ({
  __esModule: true,
  default: {put: (...args: unknown[]) => mockPut(...args), get: jest.fn(), post: jest.fn(), delete: jest.fn(), clearSession: jest.fn()},
}));

let mockServerInfo: any = null;
jest.mock('@/hooks/useServerInfo', () => ({
  useServerInfo: () => mockServerInfo,
}));
const mockOpenURL = jest.fn((_url: string) => Promise.resolve());
jest.mock('react-native/Libraries/Linking/Linking', () => ({
  __esModule: true,
  default: {
    openURL: (url: string) => mockOpenURL(url),
    addEventListener: () => ({remove: () => {}}),
    getInitialURL: () => Promise.resolve(null),
    canOpenURL: () => Promise.resolve(true),
  },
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
  mockOnline.showOnlineStatus = true;
  mockServer = 'https://coffeeshop.chat';
  mockServerInfo = null;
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

it('saves online visibility per server and account, then shows the server value on reopen', async () => {
  const tree = await mount();
  const toggle = option(tree, 'Show Online Status');
  expect(toggle.props.switchValue).toBe(true);
  mockPut.mockResolvedValueOnce({showOnlineStatus: false});
  await act(async () => toggle.props.onSwitchChange(false));
  expect(mockPut).toHaveBeenCalledWith('/api/users/me/online-status', {showOnlineStatus: false});
  expect(mockUpdate).toHaveBeenCalledWith(['onlineStatus', mockServer, 'u1'], {showOnlineStatus: false});
  await act(async () => tree.unmount());
  mockOnline.showOnlineStatus = false;
  expect(option(await mount(), 'Show Online Status').props.switchValue).toBe(false);
});

it('warns and reloads online visibility if saving failed', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  try {
    const tree = await mount();
    mockPut.mockRejectedValueOnce(new Error('offline'));
    await act(async () => option(tree, 'Show Online Status').props.onSwitchChange(false));
    expect(alert).toHaveBeenCalledWith('Could not save online status', expect.any(String));
    expect(mockUpdate).not.toHaveBeenCalled();
    expect(mockRefetch).toHaveBeenCalled();
  } finally {
    alert.mockRestore();
  }
});

it('opens legal documents on the selected server and reports the app version', async () => {
  mockServer = 'https://chat.example.org';
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
  try {
    const tree = await mount();
    expect(option(tree, 'Version').props.value).toBe(require('../../../app.json').version);
    await option(tree, 'Terms of Service').props.onPress();
    await option(tree, 'Privacy Policy').props.onPress();
    // The readable pages, never the Markdown files: a browser shows a file as raw text.
    expect(open.mock.calls).toEqual([[mockServer + '/terms'], [mockServer + '/privacy']]);
  } finally {
    open.mockRestore();
  }
});

describe('SettingsScreen — source code', () => {
  const links = (source: string | null) => ({
    links: {terms: '/TOS.md', privacy: '/PRIVACY.md', childSafety: '/CHILD-SAFETY.md', source},
  });

  it('links to the server\u2019s source, naming the licence and the host, and opens it in the browser', async () => {
    mockServerInfo = links('https://github.com/CoffeeShop-Chat/CoffeeShop.chat');
    const tree = await mount();
    const row = option(tree, 'Source code');
    expect(row.props.subtitle).toBe('AGPL-3.0 · github.com');
    await act(async () => row.props.onPress());
    expect(mockOpenURL).toHaveBeenCalledWith('https://github.com/CoffeeShop-Chat/CoffeeShop.chat');
  });

  it('says so, and cannot be tapped, when the server gives no link', async () => {
    mockServerInfo = links(null);
    const tree = await mount();
    const row = option(tree, 'Source code');
    expect(row.props.subtitle).toBe('Not provided by this server');
    expect(row.props.onPress).toBeUndefined();
  });

  it('is absent while nothing is known about the server', async () => {
    mockServerInfo = null;
    const tree = await mount();
    expect(option(tree, 'Source code')).toBeUndefined();
  });
});

