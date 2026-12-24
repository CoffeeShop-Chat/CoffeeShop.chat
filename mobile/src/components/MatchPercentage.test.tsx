import React from 'react';
import renderer, {act} from 'react-test-renderer';
import {StyleSheet} from 'react-native';
import {PaperProvider} from 'react-native-paper';
import {cafeLightTheme} from '@/theme/cafeQuotidien';
import {MatchPercentage} from './MatchPercentage';

let tree: renderer.ReactTestRenderer | null = null;

afterEach(() => {
  act(() => {
    tree?.unmount();
  });
  tree = null;
});

const render = (size: 'small' | 'medium' | 'large') => {
  act(() => {
    tree = renderer.create(
      <PaperProvider theme={cafeLightTheme}>
        <MatchPercentage percentage={25} size={size} />
      </PaperProvider>,
    );
  });
  const label = tree!.root.findAll(
    node => typeof node.type === 'string' && node.props.numberOfLines !== undefined,
  )[0];
  // The component's own outer view: the first host view carrying the gap.
  const box = tree!.root
    .findAll(node => typeof node.type === 'string' && node.props.style)
    .map(node => StyleSheet.flatten(node.props.style) ?? {})
    .find(style => style.gap === 4)!;
  return {label, box};
};

// "25% Match" wrapped onto two lines on the Discover card: the small size had a
// fixed 60 px box, narrower than the label in the mono font (reported
// 2026-12-25). The box now grows to the label, and the label never wraps.
describe('MatchPercentage', () => {
  it.each(['small', 'medium', 'large'] as const)(
    'keeps the %s label on one line in a box that can grow to fit it',
    size => {
      const {label, box} = render(size);
      expect(label.props.numberOfLines).toBe(1);
      expect(box.width).toBeUndefined();
      expect(typeof box.minWidth).toBe('number');
    },
  );
});
