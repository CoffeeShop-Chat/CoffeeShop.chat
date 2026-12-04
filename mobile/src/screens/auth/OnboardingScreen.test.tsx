import React from 'react';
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

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({navigate: jest.fn()}),
}));

const mount = async (policy: object) => {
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
const eyebrows = (tree: renderer.ReactTestRenderer) => tree.root.findAll(n => n.props.testID === 'eyebrow-text').length;
const text = (tree: renderer.ReactTestRenderer) => JSON.stringify(tree.toJSON());

describe('OnboardingScreen — joining-rule signal', () => {
  beforeEach(() => {
    mockPolicyCached.mockReset();
  });

  it('code: "invite only" eyebrow and the invitation note', async () => {
    const tree = await mount({rule: 'code', venueName: null, radiusMeters: null});
    expect(eyebrows(tree)).toBeGreaterThan(0);
    expect(text(tree)).toContain('The beta is invitation-only');
  });

  it('open: no eyebrow and no note', async () => {
    const tree = await mount({rule: 'open', venueName: null, radiusMeters: null});
    expect(eyebrows(tree)).toBe(0);
    expect(text(tree)).not.toContain('invitation-only');
  });

  it('nearby rules: no "invite only" eyebrow; the note names the venue', async () => {
    const nearby = await mount({rule: 'nearby', venueName: 'Riverside Café', radiusMeters: 500});
    expect(eyebrows(nearby)).toBe(0);
    expect(text(nearby)).toContain('Join when you are at Riverside Café.');
    const either = await mount({rule: 'nearby_or_code', venueName: 'Riverside Café', radiusMeters: 500});
    expect(text(either)).toContain('Join when you are at Riverside Café, or with a code.');
  });
});
