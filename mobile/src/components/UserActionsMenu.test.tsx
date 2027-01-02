import React from 'react';
import renderer, {act} from 'react-test-renderer';
import {PaperProvider, Text} from 'react-native-paper';
import {cafeLightTheme} from '@/theme/cafeQuotidien';

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({top: 0, bottom: 0, left: 0, right: 0}),
  SafeAreaProvider: ({children}: any) => children,
  SafeAreaInsetsContext: {Consumer: ({children}: any) => children({top: 0, bottom: 0, left: 0, right: 0})},
}));

import {UserActionsMenu} from './UserActionsMenu';

let tree: renderer.ReactTestRenderer | null = null;

afterEach(() => {
  act(() => {
    tree?.unmount();
  });
  tree = null;
});

const person = {
  id: 'u2',
  username: 'WildLion10',
  ageRange: '26-35',
  gender: 'Male',
  interests: ['Sports', 'Politics', 'Philosophy', 'Art', 'Music', 'Movies'],
  matchPercentage: 25,
} as any;

const handlers = () => ({
  onDismiss: jest.fn(),
  onMessage: jest.fn(),
  onChallenge: jest.fn(),
  onRate: jest.fn(),
  onReport: jest.fn(),
  onIgnore: jest.fn(),
});

const render = (h = handlers()) => {
  act(() => {
    tree = renderer.create(
      <PaperProvider theme={cafeLightTheme}>
        <UserActionsMenu visible user={person} {...h} />
      </PaperProvider>,
    );
  });
  const texts = tree!.root
    .findAll(node => typeof node.type === 'string' && typeof node.props.children === 'string')
    .map(node => node.props.children as string);
  const press = (label: string) => {
    const target = tree!.root.findAll(
      node => node.props.accessibilityLabel === label && typeof node.props.onPress === 'function',
    )[0];
    act(() => target.props.onPress());
  };
  return {texts, press, h};
};

// Design A of the "person actions" canvas (2026-12-25): a bottom sheet that
// shows the person first, one main action, then the others, with the two
// destructive ones last. It replaces the centred "Actions for …" dialog.
describe('UserActionsMenu (person sheet)', () => {
  it('shows who the person is: name, details and up to four interests', () => {
    const {texts} = render();
    expect(texts).toContain('WildLion10');
    expect(texts).toContain('26-35 · Male');
    expect(texts).toEqual(expect.arrayContaining(['Sports', 'Politics', 'Philosophy', 'Art', '+2']));
    expect(texts).not.toContain('Music');
  });

  it('offers the actions in order, message first and the destructive pair last', () => {
    const {texts} = render();
    const order = ['Send message', 'Challenge to a duel', 'Rate', 'Report', 'Ignore'].map(label =>
      texts.indexOf(label),
    );
    expect(order.every(index => index >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it('has no dialog title and no Cancel button, but a way to close', () => {
    const {texts, press, h} = render();
    expect(texts.some(text => text.startsWith('Actions for'))).toBe(false);
    expect(texts).not.toContain('Cancel');
    press('Close');
    expect(h.onDismiss).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['Send message', 'onMessage'],
    ['Challenge to a duel', 'onChallenge'],
    ['Rate', 'onRate'],
    ['Report', 'onReport'],
    ['Ignore', 'onIgnore'],
  ] as const)('%s runs its action and closes the sheet', (label, handler) => {
    const {press, h} = render();
    press(label);
    expect(h[handler]).toHaveBeenCalledTimes(1);
    expect(h.onDismiss).toHaveBeenCalledTimes(1);
  });

  it('offers "Remove friend" to friends only, after Rate and apart from Report and Ignore', () => {
    expect(render().texts).not.toContain('Remove friend');
    act(() => tree!.unmount());
    const h = {...handlers(), onRemoveFriend: jest.fn()};
    const {texts, press} = render(h);
    const order = ['Rate', 'Remove friend', 'Report', 'Ignore'].map(label => texts.indexOf(label));
    expect(order.every(index => index >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    press('Remove friend');
    expect(h.onRemoveFriend).toHaveBeenCalledTimes(1);
    expect(h.onDismiss).toHaveBeenCalledTimes(1);
  });

  it('can be dragged: the sheet answers vertical drags and leaves taps alone', () => {
    render();
    const sheet = tree!.root.findAll(
      node => typeof node.type === 'string' && node.props.testID === 'person-sheet',
    )[0];
    const claims = sheet.props.onMoveShouldSetResponder;
    expect(typeof claims).toBe('function');
    // A tap never starts a drag; that would swallow the buttons' presses.
    expect(sheet.props.onStartShouldSetResponder?.({nativeEvent: {touches: []}})).toBeFalsy();
  });
});

// Opened from the chat with this person (a tap on the chat header).
describe('inside a chat', () => {
  const renderInChat = (h = handlers()) => {
    act(() => {
      tree = renderer.create(
        <PaperProvider theme={cafeLightTheme}>
          <UserActionsMenu visible inChat user={person} {...h}>
            <Text testID="more-about">Night-shift nurse.</Text>
          </UserActionsMenu>
        </PaperProvider>,
      );
    });
    const labels = tree!.root
      .findAll(node => typeof node.props.accessibilityLabel === 'string' && typeof node.props.onPress === 'function')
      .map(node => node.props.accessibilityLabel as string);
    return {labels: Array.from(new Set(labels)), h};
  };

  it('does not offer "Send message" (you are already there); everything else stays', () => {
    const {labels} = renderInChat();
    expect(labels).not.toContain('Send message');
    expect(labels).toEqual(expect.arrayContaining(['Challenge to a duel', 'Rate', 'Report', 'Ignore']));
  });

  it('shows what the caller adds about the person', () => {
    renderInChat();
    expect(tree!.root.findAll(node => node.props.testID === 'more-about').length).toBeGreaterThan(0);
  });
});
