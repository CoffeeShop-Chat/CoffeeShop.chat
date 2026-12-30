import React from 'react';
import {Image, Platform} from 'react-native';
import renderer, {act} from 'react-test-renderer';
import {PaperProvider} from 'react-native-paper';
import {cafeLightTheme} from '../../theme/cafeQuotidien';
import {OnboardingScreen} from './OnboardingScreen';

const mockPolicyCached = jest.fn();

jest.mock('@services/joinApi', () => ({
  joinApi: {
    policyCached: (...args: unknown[]) => mockPolicyCached(...args),
  },
}));

const mockNavigate = jest.fn();
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({navigate: mockNavigate}),
}));

let mockServerInfo: any = null;
jest.mock('@/hooks/useServerInfo', () => ({
  useServerInfo: () => mockServerInfo,
}));

let mockServer = 'https://coffeeshop.chat';
jest.mock('@contexts/ServerContext', () => ({
  useServer: () => ({server: mockServer, isDefault: true, switchServer: jest.fn()}),
}));

const mount = async (policy: object | null) => {
  mockPolicyCached.mockResolvedValue(policy);
  let tree!: renderer.ReactTestRenderer;
  await act(async () => {
    tree = renderer.create(
      <PaperProvider theme={cafeLightTheme}>
        <OnboardingScreen />
      </PaperProvider>,
    );
  });
  return tree;
};
const text = (tree: renderer.ReactTestRenderer) => JSON.stringify(tree.toJSON());
// The server line under the card is an eyebrow too, so look for this one by its words.
const inviteOnlyEyebrow = (tree: renderer.ReactTestRenderer) => text(tree).includes('INVITE ONLY');

describe('OnboardingScreen — joining-rule signal', () => {
  beforeEach(() => {
    mockPolicyCached.mockReset();
  });

  it('code: "invite only" eyebrow and the invitation note', async () => {
    const tree = await mount({rule: 'code', venueName: null, radiusMeters: null});
    expect(inviteOnlyEyebrow(tree)).toBe(true);
    expect(text(tree)).toContain('The beta is invitation-only');
  });

  it('open: no eyebrow and no note', async () => {
    const tree = await mount({rule: 'open', venueName: null, radiusMeters: null});
    expect(inviteOnlyEyebrow(tree)).toBe(false);
    expect(text(tree)).not.toContain('invitation-only');
  });

  it('nearby rules: no "invite only" eyebrow; the note names the venue', async () => {
    const nearby = await mount({rule: 'nearby', venueName: 'Riverside Café', radiusMeters: 500});
    expect(inviteOnlyEyebrow(nearby)).toBe(false);
    expect(text(nearby)).toContain('Join when you are at Riverside Café.');
    const either = await mount({rule: 'nearby_or_code', venueName: 'Riverside Café', radiusMeters: 500});
    expect(text(either)).toContain('Join when you are at Riverside Café, or with a code.');
  });
});

describe('OnboardingScreen — when the joining rule cannot be read', () => {
  beforeEach(() => {
    mockPolicyCached.mockReset();
  });

  // Until 2026-12-29 a failed read counted as "code", so an open server's
  // welcome screen said "invite only" during any hiccup.
  it('shows neither the "invite only" eyebrow nor a joining note', async () => {
    const tree = await mount(null);
    expect(inviteOnlyEyebrow(tree)).toBe(false);
    expect(text(tree)).not.toContain('invitation-only');
    expect(text(tree)).not.toContain('Join when you are at');
  });
});

describe('OnboardingScreen — the server line', () => {
  beforeEach(() => {
    mockPolicyCached.mockReset();
    mockNavigate.mockReset();
    mockServer = 'https://coffeeshop.chat';
  });

  it('names the server the app is on', async () => {
    const tree = await mount({rule: 'open', venueName: null, radiusMeters: null});
    expect(text(tree)).toContain('SERVER · COFFEESHOP.CHAT');
    mockServer = 'https://chat.example.org:8443';
    const other = await mount({rule: 'open', venueName: null, radiusMeters: null});
    expect(text(other)).toContain('SERVER · CHAT.EXAMPLE.ORG:8443');
  });

  it('"Use a different server" opens Choose a server', async () => {
    const tree = await mount({rule: 'code', venueName: null, radiusMeters: null});
    const button = tree.root.findAll(
      n => n.props.testID === 'button-change-server' && typeof n.props.onPress === 'function',
    )[0];
    await act(async () => {
      button.props.onPress();
    });
    expect(mockNavigate).toHaveBeenCalledWith('ChooseServer');
  });
});

it('renders the two iOS welcome icons without the icon font', async () => {
  const ios = jest.replaceProperty(Platform, 'OS', 'ios');
  try {
    const tree = await mount({rule: 'open'});
    for (const testID of ['welcome-coffee-icon', 'welcome-login-icon']) {
      expect(tree.root.findAllByProps({testID}).length).toBeGreaterThan(0);
    }
  } finally {
    ios.restore();
  }
});

it('shows the CoffeeShop mark on the start button on Android too, not an icon-font cup', async () => {
  const android = jest.replaceProperty(Platform, 'OS', 'android');
  try {
    const tree = await mount({rule: 'open'});
    const cups = tree.root.findAllByType(Image).filter(image => image.props.testID === 'welcome-coffee-icon');
    expect(cups).toHaveLength(1);
    expect(tree.root.findAllByProps({icon: 'coffee'})).toHaveLength(0);
  } finally {
    android.restore();
  }
});

describe('OnboardingScreen — open source line', () => {
  const links = (source: string | null) => ({
    links: {terms: '/TOS.md', privacy: '/PRIVACY.md', childSafety: '/CHILD-SAFETY.md', source},
  });
  beforeEach(() => {
    mockPolicyCached.mockReset();
    mockServer = 'https://coffeeshop.chat';
  });
  afterEach(() => {
    mockServerInfo = null;
  });

  it('says the server is open source when it publishes its source', async () => {
    mockServerInfo = links('https://github.com/CoffeeShop-Chat/CoffeeShop.chat');
    const tree = await mount({rule: 'open', venueName: null, radiusMeters: null});
    expect(text(tree).toLowerCase()).toContain('open source · agpl-3.0');
    // A statement, not a link: nothing here should pull a newcomer out of sign-up.
    expect(text(tree)).not.toContain('github.com');
  });

  it('says nothing when the server publishes none, or is not known yet', async () => {
    mockServerInfo = links(null);
    const none = await mount({rule: 'open', venueName: null, radiusMeters: null});
    expect(text(none).toLowerCase()).not.toContain('open source');
    mockServerInfo = null;
    const unknown = await mount({rule: 'open', venueName: null, radiusMeters: null});
    expect(text(unknown).toLowerCase()).not.toContain('open source');
  });
});

