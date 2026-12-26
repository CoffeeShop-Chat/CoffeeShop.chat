import React from 'react';
import {Image} from 'react-native';
import renderer, {act} from 'react-test-renderer';
import {CupGlyph} from './CupGlyph';

describe('CupGlyph', () => {
  it('draws the mark at the asked size, tinted to the asked colour', async () => {
    let tree!: renderer.ReactTestRenderer;
    await act(async () => {
      tree = renderer.create(<CupGlyph size={40} color="#9A4526" testID="cup" />);
    });
    const image = tree.root.findByType(Image);
    expect(image.props.testID).toBe('cup');
    expect(image.props.style).toEqual({width: 40, height: 40, tintColor: '#9A4526'});
    expect(image.props.resizeMode).toBe('contain');
    await act(async () => tree.unmount());
  });

  it('is decoration: a screen reader reads the label beside it, not the picture', async () => {
    let tree!: renderer.ReactTestRenderer;
    await act(async () => {
      tree = renderer.create(<CupGlyph size={20} color="#fff" />);
    });
    expect(tree.root.findByType(Image).props.accessible).toBe(false);
    await act(async () => tree.unmount());
  });
});
