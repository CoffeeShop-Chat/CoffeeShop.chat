import React from 'react';
import renderer, {act} from 'react-test-renderer';
import {PaperProvider} from 'react-native-paper';
import {cafeLightTheme} from '../../theme/cafeQuotidien';

const mockSwitchServer = jest.fn();
const mockNavigation = {navigate: jest.fn(), goBack: jest.fn()};
let mockParams: {url: string; info: object};
let mockAppProject: string | null = 'app-project';

jest.mock('@services/serverStore', () => ({DEFAULT_SERVER: 'https://coffeeshop.chat'}));
jest.mock('@services/appFirebase', () => ({appFirebaseProjectId: () => mockAppProject}));
jest.mock('@contexts/ServerContext', () => ({
  useServer: () => ({server: 'https://coffeeshop.chat', isDefault: true, switchServer: mockSwitchServer}),
}));
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => mockNavigation,
  useRoute: () => ({params: mockParams}),
}));

import {ConfirmServerScreen} from './ConfirmServerScreen';

const info = (over: Record<string, unknown> = {}) => ({
  software: 'coffeeshop',
  apiVersion: 1,
  name: 'Riverside Café',
  operator: {name: 'Riverside Café Ltd', contact: 'hello@example.org'},
  join: {rule: 'nearby_or_code', venueName: 'Riverside Café', radiusMeters: 500},
  features: {pushProjectId: null, beanEarning: false, voiceNotes: false},
  links: {terms: '/TOS.md', privacy: '/PRIVACY.md', childSafety: '/CHILD-SAFETY.md', source: null},
  ...over,
});

let mounted: renderer.ReactTestRenderer | undefined;
const mount = async () => {
  let tree!: renderer.ReactTestRenderer;
  await act(async () => {
    tree = renderer.create(
      <PaperProvider theme={cafeLightTheme}>
        <ConfirmServerScreen />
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
const has = (tree: renderer.ReactTestRenderer, testID: string) =>
  tree.root.findAll(n => n.props.testID === testID).length > 0;
const text = (tree: renderer.ReactTestRenderer) => JSON.stringify(tree.toJSON());
const press = async (tree: renderer.ReactTestRenderer, testID: string) => {
  const node = tree.root.findAll(n => n.props.testID === testID && typeof n.props.onPress === 'function')[0];
  await act(async () => {
    await node.props.onPress();
  });
};

beforeEach(() => {
  jest.clearAllMocks();
  mockAppProject = 'app-project';
  mockParams = {url: 'https://chat.example.org', info: info()};
  mockSwitchServer.mockResolvedValue(undefined);
});

describe('ConfirmServerScreen — a server run by someone else', () => {
  it('shows the name, address, operator, contact and joining rule', async () => {
    const tree = await mount();
    const shown = text(tree);
    expect(shown).toContain('Riverside Café');
    expect(shown).toContain('chat.example.org');
    expect(shown).toContain('Riverside Café Ltd');
    expect(shown).toContain('hello@example.org');
    expect(shown).toContain('Be near Riverside Café, or have a code');
    // The name is the screen's title, as on the design canvas.
    expect(shown).toContain('Join Riverside Café?');
    expect(shown).toContain('NOT RUN BY COFFEESHOP.CHAT');
    expect(shown).toContain('ON THIS SERVER');
  });

  it('says "Not stated" when the operator gave no name or contact', async () => {
    mockParams = {url: 'https://chat.example.org', info: info({operator: {name: null, contact: null}})};
    const tree = await mount();
    expect(text(tree).match(/Not stated/g)).toHaveLength(2);
  });

  it('always carries the warning that it is run by someone else', async () => {
    const tree = await mount();
    expect(has(tree, 'callout-other-server')).toBe(true);
    expect(text(tree)).toContain('This server is run by someone else. It has its own rules, moderators and privacy policy.');
    expect(text(tree)).toContain('cannot see or act on anything that happens there');
  });

  it('says plainly what does not work there', async () => {
    const tree = await mount();
    expect(has(tree, 'feature-core-yes')).toBe(true);
    expect(has(tree, 'feature-push-no')).toBe(true);
    expect(has(tree, 'feature-beans-no')).toBe(true);
    const shown = text(tree);
    expect(shown).toContain('Works:');
    expect(shown).toContain('chat, feed, duels and friends');
    expect(shown).toContain('Not available:');
    expect(shown).toContain('push notifications. You see new messages when you open the app.');
    expect(shown).toContain('earning Beans');
  });

  it("shows push and Beans as working only when that server supports this app's", async () => {
    mockParams = {
      url: 'https://chat.example.org',
      info: info({features: {pushProjectId: 'app-project', beanEarning: true, voiceNotes: false}}),
    };
    const tree = await mount();
    expect(has(tree, 'feature-push-yes')).toBe(true);
    expect(has(tree, 'feature-beans-yes')).toBe(true);
  });

  it('"Continue to their Terms" switches to that server, handing over what was just checked', async () => {
    const tree = await mount();
    expect(text(tree)).toContain('Continue to their Terms');
    expect(mockSwitchServer).not.toHaveBeenCalled(); // showing the screen switches nothing
    await press(tree, 'button-confirm-server');
    expect(mockSwitchServer).toHaveBeenCalledTimes(1);
    expect(mockSwitchServer).toHaveBeenCalledWith('https://chat.example.org', mockParams.info);
  });

  it('"Cancel" returns without switching', async () => {
    const tree = await mount();
    expect(text(tree)).toContain('Cancel');
    await press(tree, 'button-cancel');
    expect(mockNavigation.goBack).toHaveBeenCalledTimes(1);
    expect(mockSwitchServer).not.toHaveBeenCalled();
  });
});

describe('ConfirmServerScreen — going back to the default server', () => {
  it('has no warning, and everything works', async () => {
    mockParams = {url: 'https://coffeeshop.chat', info: info({name: 'CoffeeShop.chat'})};
    const tree = await mount();
    expect(has(tree, 'callout-other-server')).toBe(false);
    expect(has(tree, 'feature-push-yes')).toBe(true);
    expect(has(tree, 'feature-beans-yes')).toBe(true);
    expect(text(tree)).toContain('Confirm the server');
    expect(text(tree)).not.toContain('NOT RUN BY');
    expect(text(tree)).toContain('Use this server');
    expect(text(tree)).not.toContain('Continue to their Terms');
  });
});
