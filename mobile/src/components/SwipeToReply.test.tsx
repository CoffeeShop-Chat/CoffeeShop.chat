import React from 'react';
import renderer, {act} from 'react-test-renderer';
import {Text} from 'react-native';
import {PaperProvider} from 'react-native-paper';
import {cafeLightTheme} from '@/theme/cafeQuotidien';
import {SwipeToReply} from './SwipeToReply';

let tree: renderer.ReactTestRenderer | null = null;

afterEach(() => {
  act(() => {
    tree?.unmount();
  });
  tree = null;
});

const mount = (onReply?: () => void) => {
  act(() => {
    tree = renderer.create(
      <PaperProvider theme={cafeLightTheme}>
        <SwipeToReply onReply={onReply}>
          <Text>hello</Text>
        </SwipeToReply>
      </PaperProvider>,
    );
  });
  return tree!.root;
};

const target = (root: renderer.ReactTestInstance) =>
  root.findAll(node => node.props.testID === 'reply-target' && typeof node.props.onLongPress === 'function');

describe('SwipeToReply', () => {
  it('starts a reply on press-and-hold', () => {
    const onReply = jest.fn();
    const root = mount(onReply);
    act(() => target(root)[0].props.onLongPress());
    expect(onReply).toHaveBeenCalledTimes(1);
  });

  it('keeps the quote and the voice player inside reachable on their own', () => {
    expect(target(mount(jest.fn()))[0].props.accessible).toBe(false);
  });

  it('leaves a message that cannot be replied to exactly as it was', () => {
    const root = mount(undefined);
    expect(target(root)).toHaveLength(0);
    expect(root.findAllByType(Text)).toHaveLength(1);
  });
});
