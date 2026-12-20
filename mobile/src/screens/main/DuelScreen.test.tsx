import React from 'react';
import renderer, {act} from 'react-test-renderer';
import {Text, TouchableOpacity} from 'react-native';
import {DuelScreen} from './DuelScreen';
import {duelApi} from '@services/duelApi';

jest.mock('@react-navigation/native', () => ({
  useRoute: () => ({params: {duelId: 'game'}}),
  useNavigation: () => ({goBack: jest.fn()}),
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({top: 0, bottom: 0, left: 0, right: 0}),
}));
jest.mock('@contexts/UserContext', () => ({
  useUser: () => ({user: {id: 'player'}}),
}));
jest.mock('@services/duelApi', () => ({
  duelApi: {detail: jest.fn(), next: jest.fn(), answer: jest.fn()},
}));

const api = jest.mocked(duelApi);
function question(index: number, remainingMs: number) {
  return {
    questionId: 'q' + index, question: 'Question ' + index, index, total: 2,
    options: ['One', 'Two'], difficulty: 'easy', interest: 'Science',
    timerMs: 15000, remainingMs,
  };
}

let screen: renderer.ReactTestRenderer;
beforeEach(async () => {
  jest.useFakeTimers();
  jest.resetAllMocks();
  api.detail.mockResolvedValue({detail:{
    id: 'game', status: 'pending', isBotOpponent: false, playMode: 'choose',
    you: {rating:1500,finished:false}, opponent: null,
  }});
  api.answer.mockResolvedValue({accepted:true, isCorrect:false, pointsAwarded:0, runComplete:false, correctAnswer:'Two'});
  await act(async () => { screen = renderer.create(<DuelScreen />); });
});
afterEach(() => {
  act(() => screen.unmount());
  jest.useRealTimers();
});

async function press(label: string) {
  const button = screen.root.findAllByType(TouchableOpacity).find(item =>
    item.findAllByType(Text).some(text => text.props.children === label));
  expect(button).toBeDefined();
  await act(async () => { await button!.props.onPress(); });
}

it('waits for a mode choice and times out a resumed second question exactly once', async () => {
  api.next.mockResolvedValueOnce({question:question(0,15000),verified:true})
    .mockResolvedValueOnce({question:question(1,300),verified:true});
  expect(api.next).not.toHaveBeenCalled();
  await press('Play ranked');
  expect(api.next).toHaveBeenCalledWith('game','player');
  await press('One');
  expect(api.answer).toHaveBeenCalledTimes(1);
  await act(async () => { jest.advanceTimersByTime(1400); });
  await act(async () => { jest.advanceTimersByTime(400); });
  expect(api.answer).toHaveBeenCalledTimes(2);
  expect(api.answer).toHaveBeenLastCalledWith('game','q1','__timeout__','player');
});

it('never requests proof for casual play or advances after leaving the screen', async () => {
  api.next.mockResolvedValue({question:question(0,15000),verified:false});
  await press('Play casual');
  expect(api.next).toHaveBeenCalledWith('game',undefined);
  await press('One');
  expect(api.answer).toHaveBeenCalledWith('game','q0','One',undefined);
  act(() => screen.unmount());
  await act(async () => { jest.advanceTimersByTime(2000); });
  expect(api.next).toHaveBeenCalledTimes(1);
});
