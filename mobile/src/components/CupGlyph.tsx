import React from 'react';
import {Image} from 'react-native';

// The CoffeeShop mark, glyph cut: a cup that is also a speech bubble, in one
// colour. It is the same drawing as the app icon and the Android status bar
// icon (scripts/renderBrandAssets.mjs renders the image; never redraw it by
// hand or swap in an icon-font cup).
//
// An image, not an icon-font glyph, on purpose: it shows on the very first
// frame on iOS, before the icon font has loaded.
const GLYPH = require('../assets/brand/cup-glyph.png');

type Props = {
  size: number;
  color: string;
  testID?: string;
};

export function CupGlyph({size, color, testID}: Props) {
  return (
    <Image
      testID={testID}
      source={GLYPH}
      accessible={false}
      resizeMode="contain"
      style={{width: size, height: size, tintColor: color}}
    />
  );
}
