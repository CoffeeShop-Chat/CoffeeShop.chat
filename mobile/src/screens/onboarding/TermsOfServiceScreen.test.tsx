import React from 'react';
import renderer, {act} from 'react-test-renderer';
import {Linking} from 'react-native';
import {PaperProvider} from 'react-native-paper';
import {cafeLightTheme} from '../../theme/cafeQuotidien';

const mockFetchTos = jest.fn();
const mockNavigation = {navigate: jest.fn(), goBack: jest.fn()};
let mockServer = 'https://coffeeshop.chat';
let mockIsDefault = true;
let mockOnLinkPress: ((url: string) => boolean) | undefined;

jest.mock('@services/tosApi', () => ({fetchTos: (...a: unknown[]) => mockFetchTos(...a)}));
jest.mock('@contexts/ServerContext', () => ({
  useServer: () => ({server: mockServer, isDefault: mockIsDefault, switchServer: jest.fn()}),
}));
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => mockNavigation,
  useRoute: () => ({params: {userData: {username: 'walk_in', interests: ['Coffee'], ageAttested: true}}}),
}));
// The real renderer is not what is under test; keep the text and the link handler.
jest.mock('react-native-markdown-display', () => {
  const {Text} = require('react-native');
  return {
    __esModule: true,
    default: (props: {children: string; onLinkPress: (url: string) => boolean}) => {
      mockOnLinkPress = props.onLinkPress;
      return <Text>{props.children}</Text>;
    },
  };
});

import {TermsOfServiceScreen} from './TermsOfServiceScreen';

let mounted: renderer.ReactTestRenderer | undefined;
const mount = async () => {
  let tree!: renderer.ReactTestRenderer;
  await act(async () => {
    tree = renderer.create(
      <PaperProvider theme={cafeLightTheme}>
        <TermsOfServiceScreen />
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
const node = (tree: renderer.ReactTestRenderer, testID: string) =>
  tree.root.findAll(n => n.props.testID === testID && typeof n.props.onPress === 'function')[0];
const has = (tree: renderer.ReactTestRenderer, testID: string) =>
  tree.root.findAll(n => n.props.testID === testID).length > 0;
const text = (tree: renderer.ReactTestRenderer) => JSON.stringify(tree.toJSON());
const press = async (tree: renderer.ReactTestRenderer, testID: string) => {
  await act(async () => {
    await node(tree, testID).props.onPress();
  });
};

let openURL: jest.SpyInstance;
beforeEach(() => {
  jest.clearAllMocks();
  mockServer = 'https://coffeeshop.chat';
  mockIsDefault = true;
  mockOnLinkPress = undefined;
  openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(true as never);
});
afterEach(() => {
  openURL.mockRestore();
});

const onOtherServer = () => {
  mockServer = 'https://chat.example.org';
  mockIsDefault = false;
};

describe('TermsOfServiceScreen — the default server', () => {
  it('falls back to the built-in summary when the Terms cannot be loaded', async () => {
    mockFetchTos.mockRejectedValue(new Error('Network request failed'));
    const tree = await mount();
    expect(text(tree)).toContain("couldn't load the full Terms");
    expect(text(tree)).toContain('1. User Conduct');
    expect(has(tree, 'text-terms-error')).toBe(false);
    expect(node(tree, 'checkbox-accept-terms').props.disabled).toBe(false);
  });
});

describe("TermsOfServiceScreen — another server's Terms", () => {
  beforeEach(onOtherServer);

  it("shows that server's Terms", async () => {
    mockFetchTos.mockResolvedValue('# Riverside Café house rules');
    const tree = await mount();
    expect(text(tree)).toContain('Riverside Café house rules');
    expect(has(tree, 'text-terms-error')).toBe(false);
  });

  it('STOPS sign-up when they cannot be loaded: no summary, nothing to accept', async () => {
    mockFetchTos.mockRejectedValue(new Error('Network request failed'));
    const tree = await mount();
    expect(has(tree, 'text-terms-error')).toBe(true);
    expect(text(tree)).toContain("Couldn't load this server's Terms.");
    expect(text(tree)).not.toContain('1. User Conduct'); // the summary is the default server's, not theirs
    expect(node(tree, 'checkbox-accept-terms').props.disabled).toBe(true);
    expect(node(tree, 'button-accept-terms').props.disabled).toBe(true);
  });

  it('"Try again" loads them and lets sign-up continue', async () => {
    mockFetchTos.mockRejectedValueOnce(new Error('Network request failed'));
    const tree = await mount();
    mockFetchTos.mockResolvedValue('# Riverside Café house rules');
    await press(tree, 'button-retry-terms');
    expect(mockFetchTos).toHaveBeenCalledTimes(2);
    expect(has(tree, 'text-terms-error')).toBe(false);
    expect(text(tree)).toContain('Riverside Café house rules');

    await press(tree, 'checkbox-accept-terms');
    await press(tree, 'button-accept-terms');
    expect(mockNavigation.navigate).toHaveBeenCalledWith('Location', expect.anything());
  });

  it('links point at that server, not at the default one', async () => {
    mockFetchTos.mockResolvedValue('See the [Privacy Policy](/PRIVACY.md).');
    const tree = await mount();

    mockOnLinkPress!('/PRIVACY.md');
    expect(openURL).toHaveBeenLastCalledWith('https://chat.example.org/PRIVACY.md');
    mockOnLinkPress!('https://elsewhere.example/page');
    expect(openURL).toHaveBeenLastCalledWith('https://elsewhere.example/page');

    for (const [label, path] of [
      ['Terms', '/terms'],
      ['Privacy Policy', '/privacy'],
      ['Child Safety Policy', '/child-safety'],
    ]) {
      const link = tree.root.findAll(n => n.props.children === label && typeof n.props.onPress === 'function')[0];
      link.props.onPress();
      expect(openURL).toHaveBeenLastCalledWith(`https://chat.example.org${path}`);
    }
    expect(JSON.stringify(openURL.mock.calls)).not.toContain('coffeeshop.chat');
  });
});
