import React from 'react';
import renderer, {act} from 'react-test-renderer';
import {PaperProvider} from 'react-native-paper';
import {cafeLightTheme} from '../../theme/cafeQuotidien';

const mockFetchServerInfo = jest.fn();
const mockKnownServers = jest.fn();
const mockSwitchServer = jest.fn();
const mockNavigation = {navigate: jest.fn(), goBack: jest.fn()};
let mockParams: {address?: string; fromSettings?: boolean} | undefined;
let mockActive = 'https://coffeeshop.chat';

jest.mock('@services/serverStore', () => ({
  ALLOW_HTTP: false,
  fetchServerInfo: (...a: unknown[]) => mockFetchServerInfo(...a),
  knownServers: (...a: unknown[]) => mockKnownServers(...a),
}));
jest.mock('@contexts/ServerContext', () => ({
  useServer: () => ({server: mockActive, isDefault: true, switchServer: mockSwitchServer}),
}));
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => mockNavigation,
  useRoute: () => ({params: mockParams}),
}));

import {ChooseServerScreen} from './ChooseServerScreen';

const info = {
  software: 'coffeeshop',
  apiVersion: 1,
  name: 'Riverside Café',
  operator: {name: null, contact: null},
  join: {rule: 'open', venueName: null, radiusMeters: null},
  features: {pushProjectId: null, beanEarning: false, voiceNotes: false},
  links: {terms: '/TOS.md', privacy: '/PRIVACY.md', childSafety: '/CHILD-SAFETY.md', source: null},
};

let mounted: renderer.ReactTestRenderer | undefined;
const mount = async () => {
  let tree!: renderer.ReactTestRenderer;
  await act(async () => {
    tree = renderer.create(
      <PaperProvider theme={cafeLightTheme}>
        <ChooseServerScreen />
      </PaperProvider>,
    );
  });
  mounted = tree;
  return tree;
};
// Unmount after every test: Paper's TextInput and Button keep timers running, and
// one that fires after Jest has torn the environment down crashes the worker.
afterEach(async () => {
  if (mounted) {
    await act(async () => mounted!.unmount());
    mounted = undefined;
  }
});
const byId = (tree: renderer.ReactTestRenderer, testID: string) =>
  tree.root.findAll(n => n.props.testID === testID);
const has = (tree: renderer.ReactTestRenderer, testID: string) => byId(tree, testID).length > 0;
const text = (tree: renderer.ReactTestRenderer) => JSON.stringify(tree.toJSON());
const type = async (tree: renderer.ReactTestRenderer, value: string) => {
  const input = tree.root.findAll(
    n => n.props.testID === 'input-server-address' && typeof n.props.onChangeText === 'function',
  )[0];
  await act(async () => {
    input.props.onChangeText(value);
  });
};
const press = async (tree: renderer.ReactTestRenderer, testID: string) => {
  const node = tree.root.findAll(n => n.props.testID === testID && typeof n.props.onPress === 'function')[0];
  await act(async () => {
    await node.props.onPress();
  });
};
const addressValue = (tree: renderer.ReactTestRenderer) =>
  tree.root.findAll(n => n.props.testID === 'input-server-address' && typeof n.props.onChangeText === 'function')[0]
    .props.value;

beforeEach(() => {
  jest.clearAllMocks();
  mockParams = undefined;
  mockActive = 'https://coffeeshop.chat';
  mockKnownServers.mockResolvedValue([{url: 'https://coffeeshop.chat', name: 'coffeeshop.chat'}]);
  mockSwitchServer.mockResolvedValue(undefined);
});

describe('ChooseServerScreen — the address', () => {
  it('starts empty, offers to stay, and lists no servers when opened from the welcome screen', async () => {
    const tree = await mount();
    expect(addressValue(tree)).toBe('');
    expect(text(tree)).toContain('Stay on coffeeshop.chat');
    expect(text(tree)).toContain('https://'); // the fixed prefix
    expect(mockKnownServers).not.toHaveBeenCalled();
  });

  it('"Stay on …" goes back without checking or switching anything', async () => {
    const tree = await mount();
    await press(tree, 'button-stay');
    expect(mockNavigation.goBack).toHaveBeenCalledTimes(1);
    expect(mockFetchServerInfo).not.toHaveBeenCalled();
    expect(mockSwitchServer).not.toHaveBeenCalled();
  });

  it('a share link fills the address in and does NOT switch or even check by itself', async () => {
    mockParams = {address: 'chat.example.org'};
    const tree = await mount();
    expect(addressValue(tree)).toBe('chat.example.org');
    expect(mockFetchServerInfo).not.toHaveBeenCalled();
    expect(mockSwitchServer).not.toHaveBeenCalled();
    expect(mockNavigation.navigate).not.toHaveBeenCalled();
  });
});

describe('ChooseServerScreen — Check server', () => {
  it('a good server: goes to the confirmation screen with its address and info, without switching', async () => {
    mockFetchServerInfo.mockResolvedValue({outcome: 'ok', url: 'https://chat.example.org', info});
    const tree = await mount();
    await type(tree, ' Chat.Example.org/ ');
    await press(tree, 'button-check-server');
    expect(mockFetchServerInfo).toHaveBeenCalledWith('https://chat.example.org');
    expect(mockNavigation.navigate).toHaveBeenCalledWith('ConfirmServer', {url: 'https://chat.example.org', info});
    expect(mockSwitchServer).not.toHaveBeenCalled();
  });

  it('an address that redirects: the confirmation screen gets the one that answered', async () => {
    mockActive = 'https://chat.example.org';
    mockFetchServerInfo.mockResolvedValue({outcome: 'ok', url: 'https://coffeeshop.chat', info});
    const tree = await mount();
    await type(tree, 'www.coffeeshop.chat');
    await press(tree, 'button-check-server');
    expect(mockFetchServerInfo).toHaveBeenCalledWith('https://www.coffeeshop.chat');
    expect(mockNavigation.navigate).toHaveBeenCalledWith('ConfirmServer', {url: 'https://coffeeshop.chat', info});
  });

  it('a share link to an address that redirects takes the same path and never switches by itself', async () => {
    mockActive = 'https://chat.example.org';
    mockParams = {address: 'www.coffeeshop.chat'};
    mockFetchServerInfo.mockResolvedValue({outcome: 'ok', url: 'https://coffeeshop.chat', info});
    const tree = await mount();
    await press(tree, 'button-check-server');
    expect(mockNavigation.navigate).toHaveBeenCalledWith('ConfirmServer', {url: 'https://coffeeshop.chat', info});
    expect(mockSwitchServer).not.toHaveBeenCalled();
  });

  it('an address that leads back to the server you are on: says so and goes nowhere', async () => {
    mockFetchServerInfo.mockResolvedValue({outcome: 'ok', url: 'https://coffeeshop.chat', info});
    const tree = await mount();
    await type(tree, 'www.coffeeshop.chat');
    await press(tree, 'button-check-server');
    expect(text(tree)).toContain('You are already on this server.');
    expect(mockNavigation.navigate).not.toHaveBeenCalled();
    expect(mockSwitchServer).not.toHaveBeenCalled();
  });

  it('an address that makes no sense: inline error, no request', async () => {
    const tree = await mount();
    await type(tree, 'not a server');
    await press(tree, 'button-check-server');
    expect(has(tree, 'text-server-error')).toBe(true);
    expect(text(tree)).toContain('Enter it like chat.example.org');
    expect(mockFetchServerInfo).not.toHaveBeenCalled();
  });

  it('http:// is refused in a release build', async () => {
    const tree = await mount();
    await type(tree, 'http://chat.example.org');
    await press(tree, 'button-check-server');
    expect(has(tree, 'text-server-error')).toBe(true);
    expect(text(tree)).toContain('Only secure (https) addresses work.');
    expect(mockFetchServerInfo).not.toHaveBeenCalled();
  });

  it('the server you are already on: says so, no request', async () => {
    const tree = await mount();
    await type(tree, 'coffeeshop.chat');
    await press(tree, 'button-check-server');
    expect(text(tree)).toContain('You are already on this server.');
    expect(mockFetchServerInfo).not.toHaveBeenCalled();
  });

  it('not a CoffeeShop server, and unreachable, each get their own inline error', async () => {
    const tree = await mount();
    await type(tree, 'chat.example.org');
    mockFetchServerInfo.mockResolvedValue({outcome: 'not_a_server'});
    await press(tree, 'button-check-server');
    expect(text(tree)).toContain('No CoffeeShop server answered at this address.');
    expect(text(tree)).toContain('Check again');
    mockFetchServerInfo.mockResolvedValue({outcome: 'unreachable'});
    await press(tree, 'button-check-server');
    expect(text(tree)).toContain("Couldn't reach that address.");
    expect(has(tree, 'callout-too-new')).toBe(false);
    expect(mockNavigation.navigate).not.toHaveBeenCalled();
  });

  it('a server that is too new uses the warn callout, not the inline error', async () => {
    mockFetchServerInfo.mockResolvedValue({outcome: 'too_new'});
    const tree = await mount();
    await type(tree, 'chat.example.org');
    await press(tree, 'button-check-server');
    expect(has(tree, 'callout-too-new')).toBe(true);
    expect(has(tree, 'text-server-error')).toBe(false);
    expect(text(tree)).toContain('This server needs a newer version of the app.');
    expect(mockNavigation.navigate).not.toHaveBeenCalled();
  });

  it('typing again clears the previous problem', async () => {
    mockFetchServerInfo.mockResolvedValue({outcome: 'too_new'});
    const tree = await mount();
    await type(tree, 'chat.example.org');
    await press(tree, 'button-check-server');
    await type(tree, 'chat.example.or');
    expect(has(tree, 'callout-too-new')).toBe(false);
  });
});

describe('ChooseServerScreen — opened from Settings', () => {
  beforeEach(() => {
    mockParams = {fromSettings: true};
    mockActive = 'https://chat.example.org';
    mockKnownServers.mockResolvedValue([
      {url: 'https://coffeeshop.chat', name: 'coffeeshop.chat'},
      {url: 'https://chat.example.org', name: 'Riverside Café'},
      {url: 'https://third.example.org', name: 'Third Place'},
    ]);
  });

  it('lists the servers this device has used, except the one it is on', async () => {
    const tree = await mount();
    expect(text(tree)).toContain('Third Place');
    expect(text(tree)).toContain('third.example.org');
    expect(text(tree)).not.toContain('Riverside Café');
    expect(text(tree)).toContain('Stay on chat.example.org');
  });

  it('one tap switches back to a server already used', async () => {
    const tree = await mount();
    const row = tree.root.findAll(n => n.props.title === 'coffeeshop.chat' && typeof n.props.onPress === 'function')[0];
    await act(async () => {
      await row.props.onPress();
    });
    expect(mockSwitchServer).toHaveBeenCalledWith('https://coffeeshop.chat');
    expect(mockFetchServerInfo).not.toHaveBeenCalled();
  });
});

// The parts of the design canvas (artboards 2 and 3) that are fixed wording.
describe('ChooseServerScreen — wording from the design', () => {
  it('title, intro, field label, helper and the share-link hint', async () => {
    const tree = await mount();
    const shown = text(tree);
    expect(shown).toContain('OTHER SERVERS');
    expect(shown).toContain('Use a different server');
    expect(shown).toContain('other communities can run their own server');
    expect(shown).toContain('Server address');
    expect(has(tree, 'text-secure-hint')).toBe(true);
    expect(shown).toContain('Only secure (https) addresses work.');
    expect(shown).toContain('Got a share link from a community?');
    expect(shown).toContain('Check server');
    expect(shown).not.toContain('Check again');
  });
});
