import React from 'react';
import renderer, {act} from 'react-test-renderer';
import {StyleSheet} from 'react-native';
import {PaperProvider} from 'react-native-paper';
import {cafeLightTheme} from '@/theme/cafeQuotidien';

jest.mock('./AudioPlayer', () => ({AudioPlayer: () => null}));

import {MessageBubble} from './MessageBubble';

let tree: renderer.ReactTestRenderer | null = null;

afterEach(() => {
  act(() => {
    tree?.unmount();
  });
  tree = null;
});

const message = (over: Record<string, unknown> = {}) =>
  ({
    id: 'm1',
    senderId: 'them',
    receiverId: 'me',
    content: 'hello',
    messageType: 'text',
    isRead: false,
    createdAt: new Date().toISOString(),
    ...over,
  }) as any;

const render = (isOwnMessage: boolean) => {
  act(() => {
    tree = renderer.create(
      <PaperProvider theme={cafeLightTheme}>
        <MessageBubble message={message()} isOwnMessage={isOwnMessage} />
      </PaperProvider>,
    );
  });
  // Host views only, each with its flattened style.
  return tree!.root
    .findAll(node => typeof node.type === 'string' && node.props.style)
    .map(node => StyleSheet.flatten(node.props.style) ?? {});
};

// On iOS a Paper `Surface` is two nested views that both carry the background.
// The width limit (78%) reached only the inner one, so the outer one stayed
// wider and its background showed to the right of a received bubble like a
// shadow (reported from an iPhone 12, 2026-12-25). Jest runs as iOS, so the
// same two layers appear here.
describe('MessageBubble', () => {
  it('paints a received bubble with exactly one view, which also carries the width limit and the border', () => {
    const painted = render(false).filter(
      style => style.backgroundColor === cafeLightTheme.colors.surface,
    );
    expect(painted).toHaveLength(1);
    expect(painted[0]).toMatchObject({maxWidth: '78%', borderWidth: 1});
  });

  it('paints a sent bubble with exactly one view, which also carries the width limit', () => {
    const painted = render(true).filter(
      style => style.backgroundColor === cafeLightTheme.colors.primary,
    );
    expect(painted).toHaveLength(1);
    expect(painted[0]).toMatchObject({maxWidth: '78%'});
  });
});

// A reply shows what it answers at the top of the bubble (design: the "Reply
// to a message" canvas, 2026-12-25).
describe('MessageBubble with a quote', () => {
  const quote = {
    name: 'WildLion10',
    text: 'Doors at 7.',
    voice: false,
    label: 'Go to the message from WildLion10: Doors at 7.',
  };
  const mount = (props: Record<string, unknown>) => {
    act(() => {
      tree = renderer.create(
        <PaperProvider theme={cafeLightTheme}>
          <MessageBubble message={message()} isOwnMessage={false} {...props} />
        </PaperProvider>,
      );
    });
    return tree!.root;
  };
  const hosts = (root: renderer.ReactTestInstance, testID: string) =>
    root.findAll(node => node.props.testID === testID && typeof node.type === 'string');
  const words = (node: renderer.ReactTestInstance): string =>
    node.children.map(child => (typeof child === 'string' ? child : words(child))).join('|');

  it('shows nothing extra for an ordinary message', () => {
    const root = mount({});
    expect(hosts(root, 'message-quote')).toHaveLength(0);
    expect(hosts(root, 'message-ring')).toHaveLength(0);
  });

  it('names the author and the line, and a tap goes to the original', () => {
    const onPressQuote = jest.fn();
    const root = mount({quote, onPressQuote});
    const block = root.findAll(
      node => node.props.testID === 'message-quote' && typeof node.props.onPress === 'function',
    )[0];
    expect(block.props.accessibilityLabel).toBe(quote.label);
    expect(words(hosts(root, 'message-quote')[0])).toContain('WildLion10');
    expect(words(hosts(root, 'message-quote')[0])).toContain('Doors at 7.');
    act(() => block.props.onPress());
    expect(onPressQuote).toHaveBeenCalledTimes(1);
  });

  it('rings the bubble while it is the original someone asked to see', () => {
    expect(hosts(mount({highlighted: true}), 'message-ring')).toHaveLength(1);
  });

  it('offers Reply to a screen reader on the message text', () => {
    const onReply = jest.fn();
    const root = mount({onReply});
    const text = root.findAll(node => typeof node.props.onAccessibilityAction === 'function')[0];
    expect(text.props.accessibilityActions).toEqual([{name: 'reply', label: 'Reply'}]);
    act(() => text.props.onAccessibilityAction({nativeEvent: {actionName: 'reply'}}));
    expect(onReply).toHaveBeenCalledTimes(1);
    // An ordinary bubble (bot chat, paused chat) offers no such action.
    act(() => tree?.unmount());
    expect(
      mount({}).findAll(node => typeof node.props.onAccessibilityAction === 'function'),
    ).toHaveLength(0);
  });
});
