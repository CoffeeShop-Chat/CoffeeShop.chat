import React from 'react';
import renderer, {act} from 'react-test-renderer';
import {PaperProvider} from 'react-native-paper';
import {cafeLightTheme} from '@/theme/cafeQuotidien';

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({top: 24, bottom: 0, left: 0, right: 0}),
  SafeAreaProvider: ({children}: any) => children,
  SafeAreaInsetsContext: {Consumer: ({children}: any) => children({top: 24, bottom: 0, left: 0, right: 0})},
}));

jest.mock('@contexts/UserContext', () => ({
  useUser: () => ({user: {id: 'me', username: 'me'}}),
}));

const mockWs = {handlers: new Set<(m: unknown) => void>()};
jest.mock('@contexts/WebSocketContext', () => ({
  useWebSocket: () => ({
    onMessage: (cb: (m: unknown) => void) => {
      mockWs.handlers.add(cb);
      return () => mockWs.handlers.delete(cb);
    },
  }),
}));

let mockRoute: {name: string; params?: Record<string, unknown>} | undefined = {name: 'FeedList'};
const mockNavigate = jest.fn();
jest.mock('@navigation/navigationService', () => ({
  navigationRef: {isReady: () => true, getCurrentRoute: () => mockRoute},
  navigate: (...args: unknown[]) => mockNavigate(...args),
}));

import {NewMessageBanner} from './NewMessageBanner';
import {BANNER_VISIBLE_MS} from '@utils/messageBanner';

let tree: renderer.ReactTestRenderer | null = null;

const mount = () => {
  act(() => {
    tree = renderer.create(
      <PaperProvider theme={cafeLightTheme}>
        <NewMessageBanner />
      </PaperProvider>,
    );
  });
};
const arrive = (senderId: string, username: string, over: Record<string, unknown> = {}) =>
  act(() => {
    mockWs.handlers.forEach(handler =>
      handler({
        id: `m-${Math.random()}`,
        senderId,
        receiverId: 'me',
        content: 'hello there',
        messageType: 'text',
        sender: {id: senderId, username, avatarUrl: null},
        ...over,
      }),
    );
  });
const texts = () =>
  tree!.root
    .findAll(node => typeof node.type === 'string' && typeof node.props.children === 'string')
    .map(node => node.props.children as string);
const banner = () =>
  tree!.root.findAll(node => node.props.testID === 'message-banner' && typeof node.props.onPress === 'function')[0];

beforeEach(() => {
  jest.useFakeTimers();
  mockWs.handlers.clear();
  mockNavigate.mockClear();
  mockRoute = {name: 'FeedList'};
});

afterEach(() => {
  act(() => {
    tree?.unmount();
  });
  tree = null;
  jest.useRealTimers();
});

describe('NewMessageBanner', () => {
  it('shows nothing until a message arrives', () => {
    mount();
    expect(texts()).toEqual([]);
  });

  it('shows who wrote and what, and opens that chat on a tap', () => {
    mount();
    arrive('u2', 'WildLion10', {content: 'Are you coming tonight?'});
    expect(texts()).toEqual(expect.arrayContaining(['WildLion10', 'Are you coming tonight?']));

    act(() => banner().props.onPress());
    expect(mockNavigate).toHaveBeenCalledWith('MainTabs', {
      screen: 'Chats',
      params: {screen: 'Chat', params: {userId: 'u2', username: 'WildLion10'}, initial: false},
    });
    expect(texts()).toEqual([]);
  });

  it('counts further messages from the same person and shows the newest', () => {
    mount();
    arrive('u2', 'WildLion10', {content: 'one'});
    arrive('u2', 'WildLion10', {content: 'two'});
    arrive('u2', 'WildLion10', {content: 'three'});
    expect(texts()).toEqual(expect.arrayContaining(['WildLion10', 'three', '3 NEW']));
    expect(texts()).not.toContain('one');
  });

  it('becomes one banner for several people, which opens the Chats list', () => {
    mount();
    arrive('u2', 'WildLion10');
    arrive('u3', 'QuietMug214');
    expect(texts()).toEqual(expect.arrayContaining(['New messages from 2 people', 'Opens Chats']));

    act(() => banner().props.onPress());
    expect(mockNavigate).toHaveBeenCalledWith('MainTabs', {
      screen: 'Chats',
      params: {screen: 'ConversationsList'},
    });
  });

  it('marks a bot and a voice message', () => {
    mount();
    arrive('b1', 'TriviaBot');
    expect(texts()).toContain('BOT');
    act(() => banner().props.onPress());
    arrive('u2', 'QuietMug214', {messageType: 'audio', content: '[Voice Message]'});
    expect(texts()).toContain('Voice message');
  });

  it('leaves by itself after about four seconds, and a new message restarts that', () => {
    mount();
    arrive('u2', 'WildLion10');
    act(() => jest.advanceTimersByTime(BANNER_VISIBLE_MS - 500));
    arrive('u2', 'WildLion10');
    act(() => jest.advanceTimersByTime(BANNER_VISIBLE_MS - 500));
    expect(texts()).toContain('WildLion10');
    act(() => jest.advanceTimersByTime(600));
    expect(texts()).toEqual([]);
  });

  it('stays away for the conversation that is open', () => {
    mockRoute = {name: 'Chat', params: {userId: 'u2'}};
    mount();
    arrive('u2', 'WildLion10');
    expect(texts()).toEqual([]);
  });

  it('is only an untappable marker during a duel', () => {
    mockRoute = {name: 'Duel'};
    mount();
    arrive('u2', 'WildLion10', {content: 'secret preview'});
    expect(texts()).toContain('1 NEW MESSAGE');
    expect(texts()).not.toContain('secret preview');
    expect(banner()).toBeUndefined();
  });
});
