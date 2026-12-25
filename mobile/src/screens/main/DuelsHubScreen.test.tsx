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

const has = (testID: string) => tree!.root.findAll(node => node.props.testID === testID).length > 0;
const wordsIn = (testID: string): string[] => {
  const host = tree!.root.findAll(node => node.props.testID === testID && typeof node.type === 'string')[0];
  return host
    .findAll(node => (node.type as unknown) === 'Text')
    .map(node => (Array.isArray(node.props.children) ? node.props.children.join('') : String(node.props.children)));
};
const duel = (id: string, uiStatus: string, opponentUsername: string) => ({...finished, id, uiStatus, opponentUsername});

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

// One list headed "active duels" held finished duels too (a phone showed
// "active duels · 1" above a duel marked "You lost", 2026-12-26).
describe('the duel list is two sections', () => {
  it('in play first (your turn on top), finished below, each with its own count', async () => {
    await show([
      duel('a', 'lost', 'Lost1'), duel('b', 'waiting', 'Wait1'),
      duel('c', 'your-turn', 'Turn1'), duel('d', 'won', 'Won1'),
    ]);
    const inPlay = wordsIn('duels-in-play');
    expect(inPlay.slice(0, 2)).toEqual(['in play', '2']);
    expect(inPlay.indexOf('Turn1')).toBeLessThan(inPlay.indexOf('Wait1'));
    expect(inPlay).not.toContain('Lost1');
    const done = wordsIn('duels-finished');
    expect(done.slice(0, 2)).toEqual(['finished', '2']);
    expect(done).toEqual(expect.arrayContaining(['Lost1', 'Won1']));
    expect(has('duels-show-all')).toBe(false);
  });

  it("the phone's case: only a lost duel, so only Finished, and nothing says active", async () => {
    await show([finished]);
    expect(has('duels-in-play')).toBe(false);
    expect(wordsIn('duels-finished').slice(0, 2)).toEqual(['finished', '1']);
    const all = tree!.root.findAll(node => (node.type as unknown) === 'Text').map(node => String(node.props.children));
    expect(all.some(text => /active duels/i.test(text))).toBe(false);
  });

  it('only duels in play: no Finished section', async () => {
    await show([duel('a', 'your-turn', 'Turn1')]);
    expect(has('duels-in-play')).toBe(true);
    expect(has('duels-finished')).toBe(false);
  });

  it('a long Finished section shows five and opens the rest on request', async () => {
    await show(Array.from({length: 7}, (_, i) => duel(`f${i}`, 'won', `Player${i}`)));
    let done = wordsIn('duels-finished');
    expect(done.slice(0, 2)).toEqual(['finished', '7']);
    expect(done).toContain('Player4');
    expect(done).not.toContain('Player5');
    const more = tree!.root.findAll(node => node.props.testID === 'duels-show-all' && typeof node.props.onPress === 'function')[0];
    expect(wordsIn('duels-show-all').join('')).toBe('Show all 7');
    await act(async () => more.props.onPress());
    done = wordsIn('duels-finished');
    expect(done).toEqual(expect.arrayContaining(['Player5', 'Player6']));
    expect(has('duels-show-all')).toBe(false);
  });

  it('no duels at all: the empty box, and neither section', async () => {
    await show([]);
    expect(has('duels-in-play')).toBe(false);
    expect(has('duels-finished')).toBe(false);
  });
});
