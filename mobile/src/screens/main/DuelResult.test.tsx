import React from 'react';
import renderer, {act} from 'react-test-renderer';
import {ScrollView, StyleSheet, Text, TouchableOpacity} from 'react-native';
import {ResultsView} from './DuelScreen';

jest.mock('@react-navigation/native', () => ({useRoute: jest.fn(), useNavigation: jest.fn()}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({top: 47, bottom: 34, left: 0, right: 0}),
}));
jest.mock('@contexts/UserContext', () => ({useUser: () => ({user: {id: 'player'}})}));
jest.mock('@services/duelApi', () => ({duelApi: {}}));

const result: any = {
  ready: true, status: 'completed', outcome: 'won', yourScore: 587, opponentScore: 444,
  isBotOpponent: false, opponentUsername: 'SwiftPhoenix63', yourRatingBefore: 1500, yourRatingAfter: 1512,
  answers: Array.from({length: 7}, (_, i) => ({
    questionId: `q${i}`, question: `Question ${i}`, yourCorrect: true, yourPoints: 100, opponentCorrect: false, opponentPoints: 0,
  })),
};

let tree: renderer.ReactTestRenderer;
const onBack = jest.fn();
const onRematch = jest.fn();
beforeEach(async () => {
  jest.clearAllMocks();
  await act(async () => {
    tree = renderer.create(<ResultsView result={result} oppName="x" onBack={onBack} onRematch={onRematch} />);
  });
});
afterEach(async () => act(async () => tree.unmount()));

const textOf = (node: renderer.ReactTestInstance) =>
  node.findAllByType(Text).map(t => [t.props.children].flat(5).join('')).join(' ');
const button = (root: renderer.ReactTestInstance, label: string) =>
  root.findAllByType(TouchableOpacity).filter(b => textOf(b).includes(label));
const marker = () => tree.root.findAll(n => n.props.testID === 'more-questions' && typeof n.type === 'string');

/** The scrolling part is 634 high; the questions start at 291, each 59 high. */
const layOut = async () => {
  const layout = (y: number, height: number) => ({nativeEvent: {layout: {x: 0, y, width: 346, height}}});
  const byId = (id: string) => tree.root.findAll(n => n.props.testID === id && typeof n.props.onLayout === 'function')[0];
  await act(async () => {
    tree.root.findByType(ScrollView).props.onLayout(layout(0, 634));
    byId('questions').props.onLayout(layout(291, 413));
    for (let i = 0; i < 7; i++) byId(`question-${i}`).props.onLayout(layout(i * 59, 59));
  });
};
const scroll = async (y: number) =>
  act(async () => tree.root.findByType(ScrollView).props.onScroll({nativeEvent: {contentOffset: {x: 0, y}}}));

// On an iPhone 12 both buttons lay below the visible area, behind the tab bar,
// with nothing to say that there was more (2027-01-01).
it('keeps both buttons outside the part that scrolls', async () => {
  const scrolling = tree.root.findByType(ScrollView);
  for (const [label, done] of [['Back to Duels', onBack], ['Rematch', onRematch]] as const) {
    expect(button(scrolling, label)).toHaveLength(0);
    const [found] = button(tree.root, label);
    expect(StyleSheet.flatten(found.props.style).minHeight).toBeGreaterThanOrEqual(48);
    await act(async () => found.props.onPress());
    expect(done).toHaveBeenCalledTimes(1);
  }
});

it('says how many questions are still below, until the last one is in view', async () => {
  expect(marker()).toHaveLength(0);
  await layOut();
  expect(textOf(marker()[0])).toBe('2 more ↓');
  await scroll(30);
  expect(textOf(marker()[0])).toBe('1 more ↓');
  await scroll(94);
  expect(marker()).toHaveLength(0);
  await scroll(0);
  expect(textOf(marker()[0])).toBe('2 more ↓');
});
