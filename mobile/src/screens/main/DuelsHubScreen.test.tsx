import React from 'react';
import renderer, {act} from 'react-test-renderer';
import {PaperProvider} from 'react-native-paper';
import {cafeLightTheme} from '@/theme/cafeQuotidien';

const mockNavigate = jest.fn();
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({navigate: mockNavigate}),
  useFocusEffect: (effect: () => void) => {
    const {useEffect} = require('react');
    // eslint-disable-next-line react-hooks/exhaustive-deps
    useEffect(() => effect(), []);
  },
}));
jest.mock('react-native-safe-area-context', () => ({
  ...jest.requireActual('react-native-safe-area-context'),
  useSafeAreaInsets: () => ({top: 0, bottom: 0, left: 0, right: 0}),
}));
const mockStats = jest.fn();
const mockList = jest.fn();
const mockCreate = jest.fn();
jest.mock('@services/duelApi', () => ({
  duelApi: {
    stats: (...args: unknown[]) => mockStats(...args),
    list: (...args: unknown[]) => mockList(...args),
    create: (...args: unknown[]) => mockCreate(...args),
  },
}));

import {DuelsHubScreen} from './DuelsHubScreen';

const finished = {
  id: 'd1', isBotOpponent: false, opponentUsername: 'FierceRabbit95',
  uiStatus: 'lost', yourScore: 700, opponentScore: 840, mode: 'casual',
};

let tree: renderer.ReactTestRenderer | null = null;
afterEach(() => {
  if (tree) act(() => tree!.unmount());
  tree = null;
});
beforeEach(() => {
  mockNavigate.mockReset();
  mockCreate.mockReset().mockResolvedValue({duel: {id: 'new-duel'}});
  mockStats.mockReset().mockResolvedValue({stats: {glickoRating: 1500, wins: 0, losses: 1, draws: 0, currentWinStreak: 0}});
});

const show = async (duels: unknown[]) => {
  mockList.mockReset().mockResolvedValue({duels});
  await act(async () => {
    tree = renderer.create(
      <PaperProvider theme={cafeLightTheme}>
        <DuelsHubScreen />
      </PaperProvider>,
    );
  });
  await act(async () => {
    await new Promise<void>(resolve => setTimeout(() => resolve(), 0));
  });
  // One button on screen is one host view; the pressable wrapper above it
  // carries the same testID and the handler.
  const shown = tree!.root.findAll(node => node.props.testID === 'duels-play-bot' && typeof node.type === 'string').length;
  const press = tree!.root.findAll(node => node.props.testID === 'duels-play-bot' && typeof node.props.onPress === 'function')[0];
  return {shown, press};
};

// "Play DuelBot" lived only inside the empty state: an account with one duel
// in its list could never start a practice round again (founder, 2026-12-26).
describe('Play DuelBot on the Duels tab', () => {
  it('is offered once when the list is empty', async () => {
    expect((await show([])).shown).toBe(1);
  });

  it('is still offered once the list has duels, and starts a practice duel', async () => {
    const {shown, press} = await show([finished]);
    expect(shown).toBe(1);
    await act(async () => press.props.onPress());
    expect(mockCreate).toHaveBeenCalledWith({vsBot: true});
    expect(mockNavigate).toHaveBeenCalledWith('Duel', {duelId: 'new-duel'});
  });
});
