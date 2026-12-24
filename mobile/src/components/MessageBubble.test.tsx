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
