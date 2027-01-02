import React from 'react';
import renderer, {act} from 'react-test-renderer';
import {Linking} from 'react-native';
import {PaperProvider} from 'react-native-paper';
import {cafeLightTheme} from '../../theme/cafeQuotidien';

const mockFetchTos = jest.fn();
const mockNavigation = {navigate: jest.fn(), goBack: jest.fn()};
let mockServer = 'https://coffeeshop.chat';
let mockIsDefault = true;

jest.mock('@services/tosApi', () => ({fetchTos: (...a: unknown[]) => mockFetchTos(...a)}));
jest.mock('@contexts/ServerContext', () => ({
  useServer: () => ({server: mockServer, isDefault: mockIsDefault, switchServer: jest.fn()}),
}));
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => mockNavigation,
  useRoute: () => ({params: {userData: {username: 'walk_in', interests: ['Coffee'], ageAttested: true}}}),
}));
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
/** Every piece of text on the screen, in order and exactly as drawn: a "\n" is a new line on the phone. */
const drawn = (tree: renderer.ReactTestRenderer) => {
  const out: string[] = [];
  const walk = (n: unknown): void => {
    if (typeof n === 'string') {
      out.push(n);
    } else if (Array.isArray(n)) {
      n.forEach(walk);
    } else if (n && typeof n === 'object') {
      walk((n as {children?: unknown}).children);
    }
  };
  walk(tree.toJSON());
  return out.join('');
};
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

  it('renders literal punctuation and HTML with the installed parser', async () => {
    mockFetchTos.mockResolvedValue('# Terms\n\nCoffee... (c) <b>rules</b>');
    const tree = await mount();
    expect(text(tree)).toContain('Coffee... (c) <b>rules</b>');
  });

  it('opens explicit web links and ignores custom schemes', async () => {
    mockFetchTos.mockResolvedValue(
      '[Local](/PRIVACY.md) [External](https://elsewhere.example/page) [Other](custom:page)',
    );
    const tree = await mount();

    const tapLink = (label: string) => {
      const link = tree.root.findAll(
        n => typeof n.props.onPress === 'function' && n.findAll(child => child.props.children === label).length > 0,
      )[0];
      link.props.onPress();
    };
    tapLink('Local');
    // The page that draws the policy, on the same server: never the Markdown file.
    expect(openURL).toHaveBeenLastCalledWith('https://chat.example.org/privacy');
    tapLink('External');
    expect(openURL).toHaveBeenLastCalledWith('https://elsewhere.example/page');

    tapLink('Other');
    expect(openURL).toHaveBeenCalledTimes(2);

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

// The Terms file is written with a line break about every 100 characters.
// Inside a paragraph that is only a space, and the website shows it so. The
// renderer's default draws each one as a real new line, so on a phone a
// sentence wrapped at the edge of the screen and then broke again in the
// middle (seen by the founder on an iPhone, 2026-12-30).
describe('TermsOfServiceScreen — line breaks inside a paragraph', () => {
  it('draws a paragraph that is wrapped in the file as one flowing paragraph', async () => {
    mockFetchTos.mockResolvedValue(
      '# Terms\n\nThese Terms govern your participation in the public beta of the service (the\n' +
        '"Service"). By creating an account and using the Service you agree to these Terms, the\n' +
        'Privacy Policy, and the Child Safety Policy.\n\nSecond paragraph.',
    );
    const tree = await mount();
    expect(drawn(tree)).toContain('of the service (the "Service"). By creating');
    expect(drawn(tree)).toContain('agree to these Terms, the Privacy Policy, and');
    expect(drawn(tree)).not.toContain('(the\n');
    expect(drawn(tree)).not.toContain('Terms, the\n');
  });

  it('still starts a new line where the file asks for one on purpose', async () => {
    // Two spaces, or a backslash, at the end of a line are a deliberate line break in Markdown.
    mockFetchTos.mockResolvedValue('Line one  \nLine two\\\nLine three');
    const tree = await mount();
    expect(drawn(tree)).toContain('Line one\nLine two\nLine three');
  });

  it('keeps list items on their own lines', async () => {
    mockFetchTos.mockResolvedValue('Rules:\n\n- first rule, which is long enough to be wrapped\n  in the file\n- second rule');
    const tree = await mount();
    expect(drawn(tree)).toContain('first rule, which is long enough to be wrapped in the file');
    // Two items, each with its own bullet.
    expect(drawn(tree).match(/·/g)).toHaveLength(2);
  });
});

