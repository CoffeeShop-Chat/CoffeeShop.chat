import React from 'react';
import renderer, {act} from 'react-test-renderer';
import {PaperProvider} from 'react-native-paper';
import {cafeLightTheme} from '../../theme/cafeQuotidien';
import {ApiError} from '@utils/apiError';

// Settings → Sign out. The warning, and what "Sign out anyway" does.

let mockEmail: {hasEmail: boolean; emailVerified?: boolean} | undefined;
let mockIsDefault = true;
const mockLogout = jest.fn(() => Promise.resolve());
const mockSetUser = jest.fn();
const mockDelete = jest.fn();
const mockClearSession = jest.fn(() => Promise.resolve());
const mockClearQueries = jest.fn();

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({navigate: jest.fn(), goBack: jest.fn(), setParams: jest.fn()}),
  useRoute: () => ({params: undefined}),
}));
jest.mock('@contexts/UserContext', () => ({
  useUser: () => ({user: {id: 'u1', username: 'QuietHeron12', interests: []}, setUser: mockSetUser, logout: mockLogout}),
}));
jest.mock('@contexts/NotificationContext', () => ({
  useNotifications: () => ({hasPermission: false, requestPermission: jest.fn(), fcmToken: null, pushAvailable: true}),
}));
jest.mock('@contexts/ThemeContext', () => ({
  useThemeContext: () => ({themeMode: 'system', setThemeMode: jest.fn()}),
}));
jest.mock('@contexts/ServerContext', () => ({
  useServer: () => ({server: mockIsDefault ? 'https://coffeeshop.chat' : 'https://chat.example.org', isDefault: mockIsDefault, switchServer: jest.fn()}),
}));
jest.mock('@tanstack/react-query', () => ({
  useQuery: ({queryKey}: {queryKey: string[]}) => ({
    data: queryKey[0] === 'emailCredential' ? mockEmail : queryKey[0] === 'dmPrivacy' ? {allowNewDms: true} : queryKey[0] === 'onlineStatus' ? {showOnlineStatus: true} : undefined,
    refetch: jest.fn(),
  }),
  useQueryClient: () => ({invalidateQueries: jest.fn(), cancelQueries: jest.fn(), setQueryData: jest.fn(), clear: mockClearQueries}),
}));
jest.mock('@services/apiClient', () => ({
  __esModule: true,
  default: {
    put: jest.fn(),
    get: jest.fn(),
    post: jest.fn(),
    delete: (...args: unknown[]) => mockDelete(...args),
    clearSession: () => mockClearSession(),
  },
}));
jest.mock('@/hooks/useServerInfo', () => ({useServerInfo: () => null}));
const mockExport = jest.fn();
jest.mock('@services/dataExport', () => ({
  exportMyData: (...args: unknown[]) => mockExport(...args),
  ExportTooLargeError: class ExportTooLargeError extends Error {},
}));

import {Alert} from 'react-native';
import {SettingsScreen} from './SettingsScreen';
import {DELETE_ACCOUNT_CONFIRM, DELETE_ACCOUNT_SUBTITLE} from '@utils/deleteAccountCopy';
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
beforeEach(() => {
  jest.clearAllMocks();
  mockEmail = {hasEmail: false};
  mockIsDefault = true;
  mockDelete.mockResolvedValue({});
});

const text = (tree: renderer.ReactTestRenderer) => JSON.stringify(tree.toJSON());
const option = (tree: renderer.ReactTestRenderer, title: string) =>
  tree.root.findAllByType(SettingsOption).find(n => n.props.title === title)!;
const press = async (tree: renderer.ReactTestRenderer, testID: string) => {
  const node = tree.root.findAll(n => n.props.testID === testID && typeof n.props.onPress === 'function')[0];
  await act(async () => {
    await node.props.onPress();
  });
};
const openWarning = async (tree: renderer.ReactTestRenderer) => {
  await act(async () => {
    option(tree, 'Sign out').props.onPress();
  });
};

describe('Settings → Delete Account', () => {
  it('the row and the first confirm say what the Privacy Policy says, not "all data"', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    const tree = await mount();

    const row = option(tree, 'Delete Account');
    expect(row.props.subtitle).toBe(DELETE_ACCOUNT_SUBTITLE);
    await act(async () => {
      row.props.onPress();
    });

    expect(alert).toHaveBeenCalledWith('Delete Account', DELETE_ACCOUNT_CONFIRM, expect.any(Array));
    expect(text(tree)).not.toMatch(/all (your )?data/i);
    alert.mockRestore();
  });
});

describe('Settings → Sign out', () => {
  it('the row is called Sign out, and the list of ignored people uses the same words as the web', async () => {
    const tree = await mount();
    expect(option(tree, 'Sign out')).toBeTruthy();
    expect(option(tree, 'Ignored people')).toBeTruthy();
    expect(text(tree)).not.toContain('Logout');
  });

  it('with no email, warns that the account cannot be signed back in to and offers to link an email', async () => {
    const tree = await mount();
    await openWarning(tree);
    const shown = text(tree);
    expect(shown).toContain('You can’t sign back in to this account');
    expect(shown).toContain('QuietHeron12 has no email linked, so it exists only on this phone.');
    expect(shown).toContain('gone for good');
    for (const label of ['Link an email', 'Stay signed in', 'Sign out anyway']) expect(shown).toContain(label);
    expect(mockLogout).not.toHaveBeenCalled();
    expect(mockDelete).not.toHaveBeenCalled();
  });

  it('on another server, the warning names it', async () => {
    mockIsDefault = false;
    const tree = await mount();
    await openWarning(tree);
    expect(text(tree)).toContain('only on this phone, on chat.example.org.');
  });

  it('"Sign out anyway" with no email deletes the account, guarded by the server, and clears the phone', async () => {
    const tree = await mount();
    await openWarning(tree);
    await press(tree, 'sign-out-confirm');
    expect(mockDelete).toHaveBeenCalledWith('/api/users/me?onlyIfAnonymous=1');
    expect(mockClearSession).toHaveBeenCalled();
    expect(mockClearQueries).toHaveBeenCalled();
    expect(mockSetUser).toHaveBeenCalledWith(null);
  });

  it('if the server says the account has an email after all, nothing is deleted: it is a plain sign-out', async () => {
    mockDelete.mockRejectedValue(new ApiError(409, 'This account has an email linked, so it was not deleted.', 'HAS_EMAIL'));
    const tree = await mount();
    await openWarning(tree);
    await press(tree, 'sign-out-confirm');
    expect(mockLogout).toHaveBeenCalledTimes(1);
    expect(mockSetUser).not.toHaveBeenCalled();
  });

  it('a failed sign-out stays signed in and says so', async () => {
    mockDelete.mockRejectedValue(new Error('Network request failed'));
    const tree = await mount();
    await openWarning(tree);
    await press(tree, 'sign-out-confirm');
    expect(text(tree)).toContain('Couldn’t sign out. Check your connection and try again.');
    expect(mockLogout).not.toHaveBeenCalled();
    expect(mockSetUser).not.toHaveBeenCalled();
    expect(mockClearSession).not.toHaveBeenCalled();
  });

  it('while the email status is unknown, nothing is ever deleted', async () => {
    mockEmail = undefined;
    const tree = await mount();
    await openWarning(tree);
    await press(tree, 'sign-out-confirm');
    expect(mockDelete).not.toHaveBeenCalled();
    expect(mockLogout).toHaveBeenCalledTimes(1);
  });

  it('an unverified email: warns, never deletes', async () => {
    mockEmail = {hasEmail: true, emailVerified: false};
    const tree = await mount();
    await openWarning(tree);
    expect(text(tree)).toContain('Verify your email first');
    expect(text(tree)).not.toContain('Link an email');
    await press(tree, 'sign-out-confirm');
    expect(mockDelete).not.toHaveBeenCalled();
    expect(mockLogout).toHaveBeenCalledTimes(1);
  });

  it('a verified email: a plain question, then a plain sign-out', async () => {
    mockEmail = {hasEmail: true, emailVerified: true};
    const tree = await mount();
    await openWarning(tree);
    expect(text(tree)).toContain('Sign out?');
    expect(text(tree)).not.toContain('gone for good');
    await press(tree, 'sign-out-confirm');
    expect(mockDelete).not.toHaveBeenCalled();
    expect(mockLogout).toHaveBeenCalledTimes(1);
  });

  it('"Stay signed in" closes the warning and changes nothing', async () => {
    const tree = await mount();
    await openWarning(tree);
    await press(tree, 'sign-out-stay');
    expect(mockDelete).not.toHaveBeenCalled();
    expect(mockLogout).not.toHaveBeenCalled();
  });
});

describe('Settings → Export my data', () => {
  let alert: jest.SpyInstance;
  beforeEach(() => {
    alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  });
  afterEach(() => alert.mockRestore());

  it('is offered in the app, where an account with no email has no other way to a copy', async () => {
    const tree = await mount();
    expect(option(tree, 'Export my data').props.subtitle).toBe('Get a copy of your account as a file');
  });

  it('exports for the signed-in person and says where the file went', async () => {
    mockExport.mockResolvedValue({kind: 'saved', fileName: 'coffeeshop-data-QuietHeron12-2026-12-29.json'});
    const tree = await mount();
    await act(async () => {
      await option(tree, 'Export my data').props.onPress();
    });
    expect(mockExport).toHaveBeenCalledWith('QuietHeron12');
    expect(alert).toHaveBeenCalledWith('Saved to Downloads', expect.stringContaining('coffeeshop-data-QuietHeron12-2026-12-29.json'));
  });

  it('says so when it fails, and claims nothing was saved', async () => {
    mockExport.mockRejectedValue(new Error('Network request failed'));
    const tree = await mount();
    await act(async () => {
      await option(tree, 'Export my data').props.onPress();
    });
    expect(alert).toHaveBeenCalledWith('Couldn’t export your data', 'Nothing was saved. Check your connection and try again.');
  });
});
