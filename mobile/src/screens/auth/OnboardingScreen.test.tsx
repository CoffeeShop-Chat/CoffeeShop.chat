import React from 'react';
import renderer, {act} from 'react-test-renderer';
import {PaperProvider} from 'react-native-paper';
import {cafeLightTheme} from '../../theme/cafeQuotidien';
import {OnboardingScreen} from './OnboardingScreen';

const mockRequiredCached = jest.fn();

jest.mock('@services/inviteApi', () => ({
  inviteApi: {
    requiredCached: (...args: unknown[]) => mockRequiredCached(...args),
  },
}));

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({navigate: jest.fn()}),
}));

const wrap = (el: React.ReactElement) =>
  renderer.create(<PaperProvider theme={cafeLightTheme}>{el}</PaperProvider>);

describe('OnboardingScreen invite-gate eyebrow', () => {
  beforeEach(() => {
    mockRequiredCached.mockReset();
  });

  it('renders the "invite only" eyebrow when the gate resolves true', async () => {
    mockRequiredCached.mockResolvedValue(true);
    let tree!: renderer.ReactTestRenderer;
    await act(async () => {
      tree = wrap(<OnboardingScreen />);
    });
    const eyebrows = tree.root.findAll(n => n.props.testID === 'eyebrow-text');
    expect(eyebrows.length).toBeGreaterThan(0);
  });

  it('renders no eyebrow when the gate resolves false', async () => {
    mockRequiredCached.mockResolvedValue(false);
    let tree!: renderer.ReactTestRenderer;
    await act(async () => {
      tree = wrap(<OnboardingScreen />);
    });
    const eyebrows = tree.root.findAll(n => n.props.testID === 'eyebrow-text');
    expect(eyebrows.length).toBe(0);
  });
});
