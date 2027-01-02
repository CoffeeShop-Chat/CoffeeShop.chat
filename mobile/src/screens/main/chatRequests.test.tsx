import React from 'react';
import renderer, {act} from 'react-test-renderer';
import {PaperProvider} from 'react-native-paper';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {cafeLightTheme} from '../../theme/cafeQuotidien';
import {useUnreadCount} from '../../hooks/useUnreadCount';
import {ChatScreen} from './ChatScreen';
import {ConversationsScreen} from './ConversationsScreen';

// Found on the first TestFlight build (2026-12-30): about 20 TriviaBot answers
// used up the account's 400 requests per 15 minutes, and every tab but Duels
// answered 429. Each answer cost about 20 requests: the chat was marked read
// about five times, and each time the conversation list and the unread count
// were loaded again. These tests render the screens that are mounted together
// in the real app and count what they send.

const mockGet = jest.fn();
const mockPost = jest.fn();
jest.mock('@services/apiClient', () => ({
  __esModule: true,
  default: {
    get: (...args: unknown[]) => mockGet(...args),
    post: (...args: unknown[]) => mockPost(...args),
    delete: jest.fn(),
  },
}));

jest.mock('@contexts/UserContext', () => ({
  useUser: () => ({user: {id: 'user-1', username: 'me'}}),
}));
jest.mock('@services/personCardApi', () => ({
  personCardApi: {get: () => Promise.reject(new Error('no card in this test'))},
}));
jest.mock('@components/UserActionsMenu', () => ({UserActionsMenu: () => null}));
jest.mock('@components/EmailVerificationBanner', () => ({EmailVerificationBanner: () => null}));
jest.mock('@components/ConversationCard', () => {
  const React2 = require('react');
  const {Text} = require('react-native');
  return {
    ConversationCard: ({conversation}: any) =>
      React2.createElement(Text, {testID: 'row'}, conversation.otherUser.username),
  };
});
// The conversation list is hidden while a chat is open on top of it.
const mockFocus = {list: true};
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({navigate: jest.fn(), goBack: jest.fn()}),
  useIsFocused: () => mockFocus.list,
  useRoute: () => ({params: {userId: 'bot-1', username: 'TriviaBot'}}),
}));

// Stable functions, as in the real context (useCallback).
const mockConnected = {now: true};
const mockHandlers = new Set<(m: unknown) => void>();
jest.mock('@contexts/WebSocketContext', () => {
  const value = {
    get isConnected() {
      return mockConnected.now;
    },
    onMessage: (cb: (m: unknown) => void) => {
      mockHandlers.add(cb);
      return () => mockHandlers.delete(cb);
    },
    onMessagesRead: () => () => {},
    onTyping: () => () => {},
    sendTyping: () => {},
    checkConnection: () => {},
  };
  return {useWebSocket: () => value};
});
jest.mock('@services/analytics', () => ({
  trackScreenView: jest.fn(),
  trackChatSessionStart: jest.fn(),
  trackChatMessage: jest.fn(),
}));
jest.mock('../../hooks/useAudioPlayer', () => ({
  useAudioPlayer: () => ({
    isPlaying: false, currentPosition: 0, play: jest.fn(), pause: jest.fn(), currentlyPlayingId: null,
  }),
}));
jest.mock('@components/MessageBubble', () => ({MessageBubble: () => null}));
const mockInput: {onSend: (m: string) => void} = {onSend: () => {}};
jest.mock('@components/MessageInput', () => ({
  MessageInput: (props: any) => {
    mockInput.onSend = props.onSend;
    return null;
  },
}));

function TabDot() {
  useUnreadCount();
  return null;
}

const row = {otherUser: {id: 'bot-1', username: 'TriviaBot'}, unreadCount: 0, isFavorite: false};
const incoming = (id: string, isRead = false) => ({
  id, senderId: 'bot-1', receiverId: 'user-1', content: id, isRead,
  createdAt: new Date().toISOString(),
});

let history: unknown[] = [];
let tree: renderer.ReactTestRenderer;
let client: QueryClient;

const advance = async (ms: number) => {
  // In small steps, so promises settle between timers as they do on a phone.
  for (let t = 0; t < ms; t += 50) {
    await act(async () => {
      await jest.advanceTimersByTimeAsync(50);
    });
  }
};
const arrive = async (message: unknown) => {
  await act(async () => {
    mockHandlers.forEach(h => h(message));
  });
};
const reads = () => mockPost.mock.calls.filter(([url]) => String(url).endsWith('/read')).length;
const gets = (url: string) => mockGet.mock.calls.filter(([u]) => u === url).length;
const total = () => mockGet.mock.calls.length + mockPost.mock.calls.length;

const mount = async (children: React.ReactNode) => {
  client = new QueryClient({
    defaultOptions: {queries: {retry: false, gcTime: 0}, mutations: {retry: false, gcTime: 0}},
  });
  await act(async () => {
    tree = renderer.create(
      <QueryClientProvider client={client}>
        <PaperProvider theme={cafeLightTheme}>{children}</PaperProvider>
      </QueryClientProvider>,
    );
  });
  await advance(2000);
};
const App = ({chat}: {chat: boolean}) => (
  <>
    <ConversationsScreen />
    <TabDot />
    {chat && <ChatScreen />}
  </>
);
const show = async (children: React.ReactNode) => {
  await act(async () => {
    tree.update(
      <QueryClientProvider client={client}>
        <PaperProvider theme={cafeLightTheme}>{children}</PaperProvider>
      </QueryClientProvider>,
    );
  });
};
/** The list first, then a chat opened on top of it. */
const openChat = async () => {
  await mount(<App chat={false} />);
  mockFocus.list = false;
  await show(<App chat />);
  await advance(2000);
};

beforeEach(() => {
  jest.useFakeTimers();
  mockFocus.list = true;
  mockConnected.now = true;
  history = [incoming('old', true)];
  mockHandlers.clear();
  mockGet.mockReset().mockImplementation((url: string) => {
    if (url === '/api/conversations') return Promise.resolve([row]);
    if (url === '/api/messages/unread/count') return Promise.resolve({count: 0});
    return Promise.resolve(history);
  });
  let sent = 0;
  mockPost.mockReset().mockImplementation((url: string, body: any) =>
    Promise.resolve(
      url === '/api/messages'
        ? {
            id: `srv-${++sent}`, senderId: 'user-1', receiverId: 'bot-1', content: body.content,
            isRead: false, createdAt: new Date().toISOString(),
          }
        : {success: true},
    ),
  );
});

afterEach(async () => {
  await act(async () => {
    tree.unmount();
    client.clear();
  });
  jest.useRealTimers();
});

describe('requests a chat makes', () => {
  it('one TriviaBot answer costs a handful of requests, not twenty', async () => {
    await openChat();
    mockGet.mockClear();
    mockPost.mockClear();

    await act(async () => mockInput.onSend('2'));
    await arrive(incoming('feedback'));
    await advance(100);
    await arrive(incoming('next question'));
    await advance(3000);

    expect(reads()).toBe(1);
    expect(gets('/api/conversations')).toBe(0); // hidden under the chat
    expect(gets('/api/messages/unread/count')).toBe(1);
    expect(total()).toBe(3); // the send, one read, one count
  });

  it('sending alone does not mark anything as read', async () => {
    await openChat();
    mockPost.mockClear();
    await act(async () => mockInput.onSend('hello'));
    await advance(3000);
    expect(reads()).toBe(0);
  });

  it('opening a chat with unread messages marks it read once, and the list is fresh on return', async () => {
    history = [incoming('a'), incoming('b')];
    await openChat();
    expect(reads()).toBe(1);
    mockFocus.list = true;
    await show(<App chat={false} />);
    await advance(2000);
    const readAt = mockPost.mock.invocationCallOrder[0];
    const lastList = Math.max(
      ...mockGet.mock.calls
        .map(([u], i) => (u === '/api/conversations' ? mockGet.mock.invocationCallOrder[i] : 0)),
    );
    expect(lastList).toBeGreaterThan(readAt);
  });

  it('loads a bot chat again after sending while the live connection is down', async () => {
    mockConnected.now = false;
    await openChat();
    const before = gets('/api/messages/bot-1');
    await act(async () => mockInput.onSend('help'));
    await advance(1000);
    expect(gets('/api/messages/bot-1')).toBe(before + 1);
  });

  it('opening a chat with nothing unread sends no read request', async () => {
    await openChat();
    expect(reads()).toBe(0);
  });

  it('a later message is marked read as well', async () => {
    await openChat();
    await arrive(incoming('first'));
    await advance(3000);
    await arrive(incoming('second'));
    await advance(3000);
    expect(reads()).toBe(2);
  });

  it('leaving the chat at once still marks the message read', async () => {
    await mount(<ChatScreen />);
    await arrive(incoming('just in time'));
    await advance(100); // on screen, but not yet reported
    expect(reads()).toBe(0);
    await show(null);
    expect(reads()).toBe(1);
  });
});

describe('a refresh that fails', () => {
  const shows = (text: string) =>
    tree.root.findAll(n => typeof n.type === 'string' && String(n.props.children).includes(text)).length > 0;

  it('keeps the conversations already on screen', async () => {
    await mount(<ConversationsScreen />);
    mockGet.mockRejectedValue(new Error('429: Too many requests'));
    await arrive(incoming('x'));
    await advance(3000);
    expect(gets('/api/conversations')).toBeGreaterThan(1);
    expect(shows('TriviaBot')).toBe(true);
    expect(shows('Error Loading')).toBe(false);
  });

  it('still says so when there is nothing to show', async () => {
    mockGet.mockRejectedValue(new Error('429: Too many requests'));
    await mount(<ConversationsScreen />);
    expect(shows('Error Loading')).toBe(true);
  });
});
