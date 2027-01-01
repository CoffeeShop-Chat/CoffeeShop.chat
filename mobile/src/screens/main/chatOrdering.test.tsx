import React from 'react';
import renderer, {act} from 'react-test-renderer';
import {FlatList} from 'react-native';
import {Button, PaperProvider} from 'react-native-paper';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {cafeLightTheme} from '../../theme/cafeQuotidien';
import {ChatScreen} from './ChatScreen';

// Founder-reported (mobile issue 5): chatting with TriviaBot, the user's message
// rendered BELOW the bot's reply. The server pushes the bot's WebSocket reply
// BEFORE returning the HTTP send-response, and this screen appended the user's own
// message only in the mutation's onSuccess — with no client-side sort — so the bot
// landed first in the raw array. The fix: sort the rendered list by createdAt
// (stable) and echo the user's own message optimistically, reconciling the temp
// row with the server copy so the two never coexist.

let mockChatName = 'TriviaBot';
const mockGet = jest.fn();
const mockPost = jest.fn();
const mockDelete = jest.fn();

jest.mock('@services/apiClient', () => ({
  __esModule: true,
  default: {
    get: (...args: unknown[]) => mockGet(...args),
    post: (...args: unknown[]) => mockPost(...args),
    delete: (...args: unknown[]) => mockDelete(...args),
  },
}));

jest.mock('@contexts/UserContext', () => ({
  useUser: () => ({user: {id: 'user-1', username: 'me'}}),
}));

// The person's card (GET /api/users/:id/card). Off by default, so every other
// test sees the screen as before; the "who you are talking to" tests turn it on.
const mockCard = jest.fn();
jest.mock('@services/personCardApi', () => ({
  personCardApi: {get: (...args: unknown[]) => mockCard(...args)},
}));
// The sheet itself has its own tests; here it only records what it was given.
const mockSheet: {props: any} = {props: null};
jest.mock('@components/UserActionsMenu', () => ({
  UserActionsMenu: (props: any) => {
    mockSheet.props = props;
    return null;
  },
}));

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({navigate: jest.fn(), goBack: jest.fn()}),
  useRoute: () => ({params: {userId: 'bot-1', username: mockChatName}}),
}));

// The WebSocket context, faked so a test can push a "newMessage" frame on cue
// (this is how the bot's reply arrives, out of band from the HTTP response).
const mockWs = {
  handlers: new Set<(m: unknown) => void>(),
  readHandlers: new Set<(readerId: string) => void>(),
  typingHandlers: new Set<(senderId: string, active: boolean) => void>(),
  sendTyping: jest.fn(),
  checkConnection: jest.fn(),
};
jest.mock('@contexts/WebSocketContext', () => ({
  useWebSocket: () => ({
    isConnected: true,
    onMessage: (cb: (m: unknown) => void) => {
      mockWs.handlers.add(cb);
      return () => mockWs.handlers.delete(cb);
    },
    onMessagesRead: (cb: (readerId: string) => void) => {
      mockWs.readHandlers.add(cb);
      return () => mockWs.readHandlers.delete(cb);
    },
    onTyping: (cb: (senderId: string, active: boolean) => void) => {
      mockWs.typingHandlers.add(cb);
      return () => mockWs.typingHandlers.delete(cb);
    },
    sendTyping: (...args: unknown[]) => mockWs.sendTyping(...args),
    checkConnection: () => mockWs.checkConnection(),
  }),
}));

// Analytics and the audio player are not under test and would drag native deps
// into the render.
jest.mock('@services/analytics', () => ({
  trackScreenView: jest.fn(),
  trackChatSessionStart: jest.fn(),
  trackChatMessage: jest.fn(),
}));

jest.mock('../../hooks/useAudioPlayer', () => ({
  useAudioPlayer: () => ({
    isPlaying: false,
    currentPosition: 0,
    play: jest.fn(),
    pause: jest.fn(),
    currentlyPlayingId: null,
  }),
}));

// Runs its own ratings query — not under test.
jest.mock('@components/ClickableStarRating', () => ({
  ClickableStarRating: () => null,
}));

// Render each bubble as a host node carrying the message's identity, so a test can
// read the rendered order (and detect duplicates / temp-vs-server ids) directly.
jest.mock('@components/MessageBubble', () => {
  const React2 = require('react');
  const {Text} = require('react-native');
  return {
    MessageBubble: ({message}: {message: any}) =>
      React2.createElement(
        Text,
        {testID: 'bubble', accessibilityLabel: message.isRead ? 'read' : 'unread'},
        `${message.id}|${message.senderId}|${message.content}`,
      ),
  };
});

// Capture the composer's onSend so a test can send without simulating the native
// text input (which pulls in the audio recorder).
const mockInput: {onSend: (m: string) => void; onTyping: (t: boolean) => void; restore: any} = {
  onSend: () => {},
  onTyping: () => {},
  restore: null,
};
jest.mock('@components/MessageInput', () => ({
  MessageInput: (props: any) => {
    mockInput.onSend = props.onSend;
    mockInput.onTyping = props.onTyping;
    mockInput.restore = props.restore;
    return null;
  },
}));

jest.mock('@components/TypingIndicator', () => {
  const React2 = require('react');
  const {Text} = require('react-native');
  return {
    TypingIndicator: ({username}: {username?: string}) =>
      React2.createElement(Text, {testID: 'typing'}, `${username} is typing`),
  };
});

/** react-query settles on a macrotask; flush one tick. */
const flush = async () => {
  await act(async () => {
    await new Promise<void>(resolve => setTimeout(() => resolve(), 0));
  });
};

const flushUntil = async (settled: () => boolean, attempts = 25) => {
  for (let i = 0; i < attempts; i++) {
    if (settled()) return;
    await flush();
  }
};

/** A promise the test resolves/rejects on cue, so an optimistic echo can be
 * observed while the send is still in flight. Registered so any left in flight
 * (the "immediate echo" test never resolves its send) can be settled at
 * teardown — a mutation stuck in `pending` otherwise keeps react-query's
 * internals referenced and Jest never exits when this file runs alone. */
const pendingDeferreds: {settle: () => void}[] = [];

const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  let settled = false;
  const promise = new Promise<T>((res, rej) => {
    resolve = value => {
      settled = true;
      res(value);
    };
    reject = reason => {
      settled = true;
      rej(reason);
    };
  });
  promise.catch(() => {});
  pendingDeferreds.push({
    settle: () => {
      if (!settled) {
        reject(new Error('teardown: deferred left unsettled'));
      }
    },
  });
  return {promise, resolve, reject};
};

const mounted: {tree: renderer.ReactTestRenderer; queryClient: QueryClient}[] =
  [];

const renderScreen = async () => {
  const queryClient = new QueryClient({
    // gcTime: 0 so no query/mutation leaves a 5-minute garbage-collection timer
    // pending — those are what kept Jest from exiting when this file runs alone
    // (queryClient.clear() in teardown doesn't reliably cancel them). Cache
    // retention only affects UNOBSERVED entries; every assertion here runs while
    // the screen is mounted (observers active), so this changes no behaviour.
    defaultOptions: {
      queries: {retry: false, gcTime: 0},
      mutations: {retry: false, gcTime: 0},
    },
  });
  let tree!: renderer.ReactTestRenderer;
  await act(async () => {
    tree = renderer.create(
      <QueryClientProvider client={queryClient}>
        <PaperProvider theme={cafeLightTheme}>
          <ChatScreen />
        </PaperProvider>
      </QueryClientProvider>,
    );
  });
  mounted.push({tree, queryClient});
  await flush();
  return tree;
};

type Bubble = {id: string; senderId: string; content: string};

const bubbles = (tree: renderer.ReactTestRenderer): Bubble[] =>
  tree.root
    // Host nodes only: RN's `Text` forwards testID to its host child, so the
    // composite AND the host both match `testID` — filter to the string-typed
    // host instance so each rendered bubble is counted exactly once.
    .findAll(n => n.props.testID === 'bubble' && typeof n.type === 'string')
    .map(n => {
      const [id, senderId, content] = String(n.props.children).split('|');
      return {id, senderId, content};
    });

beforeEach(() => {
  mockChatName = 'TriviaBot';
  mockGet.mockReset();
  mockPost.mockReset();
  mockDelete.mockReset();
  mockWs.handlers.clear();
  mockWs.readHandlers.clear();
  mockWs.typingHandlers.clear();
  mockWs.sendTyping.mockClear();
  mockWs.checkConnection.mockClear();
  mockCard.mockReset();
  mockCard.mockRejectedValue(new Error('no card in this test'));
  mockSheet.props = null;
  // markAsRead posts to /read; default it (and any stray POST) to a no-op.
  mockPost.mockResolvedValue({});
});

afterEach(async () => {
  // Settle any send a test left in flight (the "immediate echo" case never
  // resolves it) so its mutation leaves `pending` — rejecting just drives the
  // mutation's onError, which only drops the optimistic temp row, so nothing
  // under test is weakened. Assertions have already run by teardown.
  await act(async () => {
    pendingDeferreds.forEach(d => d.settle());
  });
  await flush();
  await act(async () => {
    mounted.forEach(({tree, queryClient}) => {
      tree.unmount();
      queryClient.clear();
    });
  });
  mounted.length = 0;
  pendingDeferreds.length = 0;
});

const emitWs = async (message: Record<string, unknown>) => {
  await act(async () => {
    mockWs.handlers.forEach(h => h(message));
  });
  await flush();
};

describe('ChatScreen message ordering', () => {
  it('renders the user message before a bot reply that arrives (WS) before the send resolves', async () => {
    mockGet.mockResolvedValue([]); // empty history

    // The send stays in flight until we resolve it, so we can land the bot's WS
    // reply first — exactly the production race.
    const send = deferred<any>();
    mockPost.mockImplementation((url: string) => {
      if (String(url).endsWith('/read')) return Promise.resolve({});
      if (url === '/api/messages') return send.promise;
      return Promise.resolve({});
    });

    const tree = await renderScreen();

    const t0 = Date.now();
    await act(async () => {
      mockInput.onSend('user hello');
    });

    // Bot reply lands via WebSocket BEFORE the HTTP send-response returns.
    await emitWs({
      id: 'bot-msg-1',
      senderId: 'bot-1',
      receiverId: 'user-1',
      content: 'bot reply',
      createdAt: new Date(t0 + 5000).toISOString(),
    });

    // Now the send resolves with the server's copy of the user's message.
    send.resolve({
      id: 'srv-1',
      senderId: 'user-1',
      receiverId: 'bot-1',
      content: 'user hello',
      createdAt: new Date(t0 + 1000).toISOString(),
    });
    await flushUntil(() => bubbles(tree).some(b => b.id === 'srv-1'));

    const order = bubbles(tree);
    expect(order.map(b => b.content)).toEqual(['user hello', 'bot reply']);
    expect(order.map(b => b.senderId)).toEqual(['user-1', 'bot-1']);
  });

  // Found 2026-12-31 in a two-hour TriviaBot game on a phone whose clock ran a
  // little ahead of the server's. The row being sent carried the phone's time,
  // so it sat BELOW the bot's reply until the server's copy took its place: the
  // last rows changed places on every answer, and the list lost track of its end.
  it('keeps a message that is still being sent above a reply the server stamped earlier', async () => {
    const t0 = Date.now();
    mockGet.mockResolvedValue([
      {
        id: 'old-1',
        senderId: 'bot-1',
        receiverId: 'user-1',
        content: 'earlier',
        createdAt: new Date(t0 - 60000).toISOString(),
      },
    ]);
    const send = deferred<any>();
    mockPost.mockImplementation((url: string) => {
      if (String(url).endsWith('/read')) return Promise.resolve({});
      if (url === '/api/messages') return send.promise;
      return Promise.resolve({});
    });

    const tree = await renderScreen();
    await act(async () => {
      mockInput.onSend('my answer');
    });

    // The server's clock is behind the phone's: its reply carries an earlier
    // time than the row the phone has just added.
    await emitWs({
      id: 'bot-msg-1',
      senderId: 'bot-1',
      receiverId: 'user-1',
      content: 'bot reply',
      createdAt: new Date(t0 - 300).toISOString(),
    });

    // Still being sent, and already where it will stay.
    expect(bubbles(tree).map(b => b.content)).toEqual([
      'earlier',
      'my answer',
      'bot reply',
    ]);
    expect(bubbles(tree)[1].id.startsWith('temp-')).toBe(true);

    send.resolve({
      id: 'srv-1',
      senderId: 'user-1',
      receiverId: 'bot-1',
      content: 'my answer',
      createdAt: new Date(t0 - 400).toISOString(),
    });
    await flushUntil(() => bubbles(tree).some(b => b.id === 'srv-1'));

    expect(bubbles(tree).map(b => b.id)).toEqual(['old-1', 'srv-1', 'bot-msg-1']);
  });

  it('puts a message sent into an empty chat first, whatever the two clocks say', async () => {
    const t0 = Date.now();
    mockGet.mockResolvedValue([]);
    const send = deferred<any>();
    mockPost.mockImplementation((url: string) => {
      if (String(url).endsWith('/read')) return Promise.resolve({});
      if (url === '/api/messages') return send.promise;
      return Promise.resolve({});
    });

    const tree = await renderScreen();
    await act(async () => {
      mockInput.onSend('start');
    });
    await emitWs({
      id: 'bot-msg-1',
      senderId: 'bot-1',
      receiverId: 'user-1',
      content: 'bot reply',
      createdAt: new Date(t0 - 300).toISOString(),
    });

    expect(bubbles(tree).map(b => b.content)).toEqual(['start', 'bot reply']);
  });

  it('echoes the user message immediately on send, before the server responds', async () => {
    mockGet.mockResolvedValue([]);
    const send = deferred<any>();
    mockPost.mockImplementation((url: string) => {
      if (String(url).endsWith('/read')) return Promise.resolve({});
      if (url === '/api/messages') return send.promise;
      return Promise.resolve({});
    });

    const tree = await renderScreen();
    expect(bubbles(tree)).toHaveLength(0);

    await act(async () => {
      mockInput.onSend('instant echo');
    });
    await flushUntil(() => bubbles(tree).length === 1);

    // Visible without any server round-trip (the send is still in flight) — an
    // optimistic temp row.
    const echoed = bubbles(tree);
    expect(echoed).toHaveLength(1);
    expect(echoed[0].content).toBe('instant echo');
    expect(echoed[0].senderId).toBe('user-1');
    expect(echoed[0].id.startsWith('temp-')).toBe(true);
  });

  it('reconciles the temp echo with the server copy — no duplicate once it lands', async () => {
    mockGet.mockResolvedValue([]);
    const send = deferred<any>();
    mockPost.mockImplementation((url: string) => {
      if (String(url).endsWith('/read')) return Promise.resolve({});
      if (url === '/api/messages') return send.promise;
      return Promise.resolve({});
    });

    const tree = await renderScreen();
    await act(async () => {
      mockInput.onSend('reconcile me');
    });
    await flushUntil(() => bubbles(tree).length === 1);
    expect(bubbles(tree)).toHaveLength(1);

    send.resolve({
      id: 'srv-42',
      senderId: 'user-1',
      receiverId: 'bot-1',
      content: 'reconcile me',
      createdAt: new Date().toISOString(),
    });
    await flushUntil(() => bubbles(tree).some(b => b.id === 'srv-42'));

    const rows = bubbles(tree).filter(b => b.content === 'reconcile me');
    expect(rows).toHaveLength(1); // temp replaced in place, not duplicated
    expect(rows[0].id).toBe('srv-42');
    expect(bubbles(tree).some(b => b.id.startsWith('temp-'))).toBe(false);
  });

  it('sorts by createdAt and keeps insertion order on exact-timestamp ties', async () => {
    const ts = new Date('2026-07-16T10:00:00.000Z').toISOString();
    const earlier = new Date('2026-07-16T09:00:00.000Z').toISOString();
    // Inserted A, B (same timestamp) then C (earlier). Correct render order is
    // C first (earliest), then A, B preserved in insertion order.
    mockGet.mockResolvedValue([
      {id: 'A', senderId: 'bot-1', receiverId: 'user-1', content: 'A', createdAt: ts},
      {id: 'B', senderId: 'bot-1', receiverId: 'user-1', content: 'B', createdAt: ts},
      {id: 'C', senderId: 'bot-1', receiverId: 'user-1', content: 'C', createdAt: earlier},
    ]);

    const tree = await renderScreen();
    await flushUntil(() => bubbles(tree).length === 3);

    expect(bubbles(tree).map(b => b.id)).toEqual(['C', 'A', 'B']);
  });
});

// The list is asked for its end when there is a reason (a row was added, its
// frame changed), and once more 350 ms after the last request of a burst
// (mobile/src/utils/followEnd.ts). Someone who starts to scroll back inside
// that time is reading: the second pass must leave them be.
const TRIVIA_QUESTION = `Here's an easy question about Technology:

What company makes the iPhone?

1. Google
2. Samsung
3. Microsoft
4. Apple

Type the number (1-4) of your answer!`;

// A message typed while offline was lost: the box had been cleared, and the row
// went away with the alert (found on a Pixel, 2027-01-01).
describe('a message that could not be sent', () => {
  const failToSend = async (send: () => void | Promise<void>) => {
    const alert = jest.spyOn(require('react-native').Alert, 'alert').mockImplementation(() => {});
    mockPost.mockRejectedValue(new Error('Network request failed'));
    await act(async () => send());
    await flush();
    expect(alert).toHaveBeenCalledWith('Message not sent', 'Network request failed');
    alert.mockRestore();
  };

  it('goes back to the text box', async () => {
    mockChatName = 'Sam';
    mockGet.mockResolvedValue([]);
    const tree = await renderScreen();
    await failToSend(() => mockInput.onSend('hello there'));

    expect(mockInput.restore).toEqual(expect.objectContaining({text: 'hello there'}));
    expect(bubbles(tree)).toHaveLength(0);
    // The same words failing again are given back again.
    const first = mockInput.restore;
    await failToSend(() => mockInput.onSend('hello there'));
    expect(mockInput.restore).not.toBe(first);
    expect(mockInput.restore.text).toBe('hello there');
  });

  it('does not put a tapped trivia answer in the text box', async () => {
    mockGet.mockResolvedValue([
      {id: 'q1', senderId: 'bot-1', receiverId: 'user-1', createdAt: '2026-07-14T10:00:00.000Z', content: TRIVIA_QUESTION},
    ]);
    const tree = await renderScreen();
    await flushUntil(() => tree.root.findAll(n => typeof n.props.onAnswer === 'function').length > 0);
    await failToSend(() => tree.root.findAll(n => typeof n.props.onAnswer === 'function')[0].props.onAnswer(2));
    expect(mockInput.restore).toBeNull();
  });
});

describe('staying at the newest message', () => {
  let toEnd: jest.Mock;
  let responder: jest.SpyInstance;

  const openChat = async () => {
    mockGet.mockResolvedValue([
      {
        id: 'old-1',
        senderId: 'bot-1',
        receiverId: 'user-1',
        content: 'earlier',
        createdAt: new Date(Date.now() - 60000).toISOString(),
      },
    ]);
    const tree = await renderScreen();
    await flushUntil(() => bubbles(tree).length === 1);
    // From here on the screen's timers are the test's to move. Whatever the
    // opening asked for is not under test.
    jest.useFakeTimers();
    toEnd.mockClear();
    return tree.root.findByType(FlatList);
  };

  beforeEach(() => {
    toEnd = jest.fn();
    responder = jest
      .spyOn(FlatList.prototype, 'getScrollResponder')
      .mockReturnValue({scrollToEnd: toEnd} as any);
  });

  afterEach(() => {
    jest.useRealTimers();
    responder.mockRestore();
  });

  // The list reports a new size whenever rows are measured, mounted or dropped.
  // Answering every report with a jump made a long chat move by itself for as
  // long as it stayed open (Pixel, 2027-01-01): a size change alone is no reason.
  it('does not move for a size change that has no reason behind it', async () => {
    const list = await openChat();
    // Let whatever the opening armed run out.
    await act(async () => {
      jest.advanceTimersByTime(3000);
    });
    toEnd.mockClear();

    await act(async () => {
      list.props.onContentSizeChange(0, 83310);
      list.props.onContentSizeChange(0, 83362);
      list.props.onContentSizeChange(0, 83310);
    });
    await act(async () => {
      jest.advanceTimersByTime(1000);
    });

    expect(toEnd).not.toHaveBeenCalled();
  });

  it('goes to the end when its frame changes, follows the growth that comes with it, and settles once', async () => {
    const list = await openChat();
    await act(async () => {
      jest.advanceTimersByTime(3000);
    });
    toEnd.mockClear();

    // The keyboard opens: the list is shorter now.
    await act(async () => {
      list.props.onLayout({nativeEvent: {layout: {x: 0, y: 0, width: 360, height: 400}}});
    });
    expect(toEnd.mock.calls).toEqual([[{animated: false}]]);

    await act(async () => {
      list.props.onContentSizeChange(0, 90000);
    });
    expect(toEnd).toHaveBeenCalledTimes(2);

    await act(async () => {
      jest.advanceTimersByTime(350);
    });
    expect(toEnd.mock.calls).toEqual([[{animated: false}], [{animated: false}], [{animated: false}]]);
  });

  it('does not pull back someone who has started to scroll', async () => {
    const list = await openChat();
    await act(async () => {
      jest.advanceTimersByTime(3000);
    });
    toEnd.mockClear();

    await act(async () => {
      list.props.onLayout({nativeEvent: {layout: {x: 0, y: 0, width: 360, height: 400}}});
    });
    await act(async () => {
      list.props.onScrollBeginDrag?.();
    });
    await act(async () => {
      list.props.onContentSizeChange(0, 90000);
      jest.advanceTimersByTime(1000);
    });

    expect(toEnd).toHaveBeenCalledTimes(1);
  });
});

describe('private check-ins', () => {
  it.each(['No', 'Yes, block'])('keeps the message visible and handles %s separately from a report', async choice => {
    mockChatName = 'Sam';
    const message = {
      id: 'check-in', senderId: 'bot-1', receiverId: 'user-1',
      content: 'fuck you', messageType: 'text', safetyPrompt: 'language',
      createdAt: new Date().toISOString(),
    };
    mockGet.mockResolvedValue([message]);
    const tree = await renderScreen();
    const buttons = () => tree.root.findAllByType(Button).filter(b => b.props.children === choice);
    await flushUntil(() => buttons().length > 0);
    expect(bubbles(tree)[0].content).toBe('fuck you');
    await act(async () => buttons()[0].props.onPress());
    if (choice === 'No') {
      expect(mockPost).toHaveBeenCalledWith('/api/messages/check-in/dismiss-prompt');
      expect(buttons()).toHaveLength(0);
      expect(bubbles(tree)).toHaveLength(1);
      await emitWs({...message, id: 'after-stop', safetyPrompt: 'boundary',
        createdAt: new Date(Date.now() + 1000).toISOString()});
      await flushUntil(() => buttons().length > 0);
      expect(buttons()).toHaveLength(1);
    } else {
      expect(mockPost).toHaveBeenCalledWith('/api/users/ignore', {userId: 'bot-1'});
    }
    expect(mockPost.mock.calls.some(call => call[0] === '/api/users/report')).toBe(false);
  });
});

it('keeps reporting available and suppresses outgoing messages during a safety pause', async () => {
  mockChatName = 'Sam';
  mockGet.mockImplementation(async (url:string) => url.endsWith('/contact') ? {paused:true} : []);
  const tree = await renderScreen();
  const report = () => tree.root.findAllByType(Button).find(b => b.props.children === 'Report concern');
  await flushUntil(() => !!report());
  expect(report()).toBeDefined();
  await act(async () => mockInput.onSend('unsent'));
  expect(mockPost.mock.calls.some(call => call[0] === '/api/messages')).toBe(false);
  expect(bubbles(tree)).toHaveLength(0);
});

// The server tells the sender, live, when the other person has read their
// messages ({type: 'messagesRead', readerId}). Before this the ticks changed only
// after leaving the chat and coming back.
describe('read ticks', () => {
  const readStates = (tree: renderer.ReactTestRenderer) =>
    tree.root
      .findAll(n => n.props.testID === 'bubble' && typeof n.type === 'string')
      .map(n => `${String(n.props.children).split('|')[0]}:${n.props.accessibilityLabel}`);
  const emitRead = async (readerId: string) => {
    await act(async () => {
      mockWs.readHandlers.forEach(h => h(readerId));
    });
    await flush();
  };
  const history = () => [
    {id: 'mine-1', senderId: 'user-1', receiverId: 'bot-1', content: 'one', isRead: true, createdAt: '2026-12-25T10:00:00.000Z'},
    {id: 'theirs', senderId: 'bot-1', receiverId: 'user-1', content: 'two', isRead: false, createdAt: '2026-12-25T10:01:00.000Z'},
    {id: 'mine-2', senderId: 'user-1', receiverId: 'bot-1', content: 'three', isRead: false, createdAt: '2026-12-25T10:02:00.000Z'},
  ];

  it('turn to read at once when the person in this chat reads them', async () => {
    mockGet.mockResolvedValue(history());
    const tree = await renderScreen();
    await flushUntil(() => bubbles(tree).length === 3);
    expect(readStates(tree)).toEqual(['mine-1:read', 'theirs:unread', 'mine-2:unread']);

    await emitRead('bot-1');

    // Only my own messages change; theirs is not mine to mark.
    expect(readStates(tree)).toEqual(['mine-1:read', 'theirs:unread', 'mine-2:read']);
  });

  it('stay as they are when someone in another chat read theirs', async () => {
    mockGet.mockResolvedValue(history());
    const tree = await renderScreen();
    await flushUntil(() => bubbles(tree).length === 3);

    await emitRead('someone-else');

    expect(readStates(tree)).toEqual(['mine-1:read', 'theirs:unread', 'mine-2:unread']);
  });
});

// "… is typing" in the open chat: shown for the person in this chat only, and
// sent while this person types.
describe('typing indicator', () => {
  const showing = (tree: renderer.ReactTestRenderer) =>
    tree.root.findAll(n => n.props.testID === 'typing' && typeof n.type === 'string').length > 0;
  const emitTyping = async (senderId: string, active: boolean) => {
    await act(async () => {
      mockWs.typingHandlers.forEach(h => h(senderId, active));
    });
    await flush();
  };

  it('appears when the person in this chat types and goes when they stop', async () => {
    mockGet.mockResolvedValue([]);
    const tree = await renderScreen();
    expect(showing(tree)).toBe(false);

    await emitTyping('bot-1', true);
    expect(showing(tree)).toBe(true);

    await emitTyping('bot-1', false);
    expect(showing(tree)).toBe(false);
  });

  it('does not appear for someone typing in another chat', async () => {
    mockGet.mockResolvedValue([]);
    const tree = await renderScreen();

    await emitTyping('someone-else', true);
    expect(showing(tree)).toBe(false);
  });

  it('goes as soon as their message arrives', async () => {
    mockGet.mockResolvedValue([]);
    const tree = await renderScreen();
    await emitTyping('bot-1', true);
    expect(showing(tree)).toBe(true);

    await emitWs({id: 'in-1', senderId: 'bot-1', receiverId: 'user-1', content: 'hi', createdAt: new Date().toISOString()});
    expect(showing(tree)).toBe(false);
  });

  it('tells the other person when this person types and when they stop', async () => {
    mockGet.mockResolvedValue([]);
    await renderScreen();

    await act(async () => mockInput.onTyping(true));
    await act(async () => mockInput.onTyping(true));
    await act(async () => mockInput.onTyping(false));

    expect(mockWs.sendTyping.mock.calls).toEqual([['bot-1', true], ['bot-1', false]]);
  });
});


// Replying to one particular message (design: the "Reply to a message" canvas,
// 2026-12-25). The screen sends only the id of the message being answered; the
// quote in a bubble is whatever the server built from the stored original.
describe('replying to a message', () => {
  const their = {
    id: 'm1', senderId: 'bot-1', receiverId: 'user-1', content: 'Doors at 7.',
    messageType: 'text', createdAt: new Date(Date.now() - 60000).toISOString(),
  };

  const bubbleProps = (tree: renderer.ReactTestRenderer) =>
    tree.root
      .findAll(n => typeof n.type !== 'string' && !!n.props.message && 'isOwnMessage' in n.props)
      .map(n => n.props);
  const byTestId = (tree: renderer.ReactTestRenderer, testID: string) =>
    tree.root.findAll(n => n.props.testID === testID && typeof n.type === 'string');
  const textOf = (node: renderer.ReactTestInstance): string =>
    node.children.map(c => (typeof c === 'string' ? c : textOf(c))).join('');
  const sends = () => mockPost.mock.calls.filter(([url]) => url === '/api/messages');

  beforeEach(() => {
    mockChatName = 'WildLion10';
    mockGet.mockImplementation((url: string) =>
      Promise.resolve(String(url).endsWith('/contact') ? {paused: false} : [their]));
  });

  it('shows whom is being answered, sends that message id, and clears the bar', async () => {
    const tree = await renderScreen();
    await flushUntil(() => bubbleProps(tree).length === 1);
    expect(byTestId(tree, 'reply-bar')).toHaveLength(0);

    await act(async () => bubbleProps(tree)[0].onReply());
    const bar = byTestId(tree, 'reply-bar');
    expect(bar).toHaveLength(1);
    expect(textOf(bar[0])).toContain('Replying to WildLion10');
    expect(textOf(bar[0])).toContain('Doors at 7.');

    const send = deferred<any>();
    mockPost.mockImplementation((url: string) =>
      url === '/api/messages' ? send.promise : Promise.resolve({}));
    await act(async () => mockInput.onSend("I'll be there"));

    expect(sends()).toEqual([
      ['/api/messages', {receiverId: 'bot-1', content: "I'll be there", replyToId: 'm1'}],
    ]);
    expect(byTestId(tree, 'reply-bar')).toHaveLength(0);
    // The message shows its quote at once, before the server answers.
    expect(bubbleProps(tree)[1].quote).toMatchObject({name: 'WildLion10', text: 'Doors at 7.', voice: false});
  });

  it('sends an ordinary message after the reply is cancelled', async () => {
    const tree = await renderScreen();
    await flushUntil(() => bubbleProps(tree).length === 1);
    await act(async () => bubbleProps(tree)[0].onReply());
    await act(async () => tree.root.findAll(n => n.props.testID === 'reply-cancel' && typeof n.props.onPress === 'function')[0].props.onPress());
    expect(byTestId(tree, 'reply-bar')).toHaveLength(0);

    mockPost.mockImplementation((url: string) => Promise.resolve(url === '/api/messages'
      ? {id: 'm9', senderId: 'user-1', receiverId: 'bot-1', content: 'hello', createdAt: new Date().toISOString()}
      : {}));
    await act(async () => mockInput.onSend('hello'));
    expect(sends()).toEqual([['/api/messages', {receiverId: 'bot-1', content: 'hello'}]]);
  });

  it('shows the quote the server sent and rings the original when the quote is tapped', async () => {
    const reply = {
      id: 'm2', senderId: 'user-1', receiverId: 'bot-1', content: 'On my way', messageType: 'text',
      createdAt: new Date().toISOString(), replyToId: 'm1',
      replyTo: {id: 'm1', senderId: 'bot-1', preview: 'Doors at 7.', kind: 'text'},
    };
    mockGet.mockImplementation((url: string) =>
      Promise.resolve(String(url).endsWith('/contact') ? {paused: false} : [their, reply]));
    const tree = await renderScreen();
    await flushUntil(() => bubbleProps(tree).length === 2);

    const [original, answer] = bubbleProps(tree);
    expect(original.quote).toBeNull();
    expect(answer.quote).toEqual({
      name: 'WildLion10', text: 'Doors at 7.', voice: false,
      label: 'Go to the message from WildLion10: Doors at 7.',
    });
    expect(original.highlighted).toBe(false);

    await act(async () => answer.onPressQuote());
    expect(bubbleProps(tree)[0].highlighted).toBe(true);
    expect(bubbleProps(tree)[1].highlighted).toBe(false);
  });

  it('is not offered in a chat with a bot', async () => {
    mockChatName = 'SupportBot';
    const tree = await renderScreen();
    await flushUntil(() => bubbleProps(tree).length === 1);
    expect(bubbleProps(tree)[0].onReply).toBeUndefined();
  });

  it('is not offered while the conversation is paused', async () => {
    mockGet.mockImplementation((url: string) =>
      Promise.resolve(String(url).endsWith('/contact') ? {paused: true} : [their]));
    const tree = await renderScreen();
    await flushUntil(() => bubbleProps(tree).length === 1 && bubbleProps(tree)[0].onReply === undefined);
    expect(bubbleProps(tree)[0].onReply).toBeUndefined();
  });
});

// The chat window used to show a name and nothing else (founder, 2026-12-25).
describe('who you are talking to', () => {
  const otter = {
    id: 'bot-1', username: 'WildLion10', avatarUrl: null, ageRange: '26-35', gender: 'Male',
    bio: 'Football and long walks.', interests: ['Sports', 'Politics'], sharedInterests: ['Sports'],
    matchPercentage: 25, distance: null, averageRating: 0, ratingCount: 0, lastActive: null,
  };
  const message = {
    id: 'm1', senderId: 'bot-1', receiverId: 'user-1', content: 'Hello.',
    messageType: 'text', createdAt: new Date(Date.now() - 60000).toISOString(),
  };
  const textOf = (tree: renderer.ReactTestRenderer, testID: string) => {
    const found = tree.root.findAll(node => node.props.testID === testID && typeof node.type === 'string');
    return found.length ? found[0].props.children : null;
  };
  const has = (tree: renderer.ReactTestRenderer, testID: string) =>
    tree.root.findAll(node => node.props.testID === testID).length > 0;

  beforeEach(() => {
    mockChatName = 'WildLion10';
    mockCard.mockResolvedValue(otter);
  });

  it('a new conversation opens with the person\'s card', async () => {
    mockGet.mockImplementation((url: string) =>
      Promise.resolve(String(url).endsWith('/contact') ? {paused: false} : []));
    const tree = await renderScreen();
    await flushUntil(() => has(tree, 'chat-intro-card'));
    expect(mockCard).toHaveBeenCalledWith('bot-1');
    expect(textOf(tree, 'chat-intro-where')).toBe('26-35 · Male');
    expect(textOf(tree, 'chat-intro-hint')).toBe('You both like Sports. Say hello.');
  });

  it('the header says who this is while you talk, and the card gives way to the messages', async () => {
    mockGet.mockImplementation((url: string) =>
      Promise.resolve(String(url).endsWith('/contact') ? {paused: false} : [message]));
    const tree = await renderScreen();
    await flushUntil(() => textOf(tree, 'chat-header-line') !== null);
    expect(textOf(tree, 'chat-header-name')).toBe('WildLion10');
    expect(textOf(tree, 'chat-header-line')).toBe('26-35 · Male · 25% match');
    expect(has(tree, 'chat-intro-card')).toBe(false);
  });

  it('a tap on the header opens the card as a sheet, without "Send message"', async () => {
    mockGet.mockImplementation((url: string) =>
      Promise.resolve(String(url).endsWith('/contact') ? {paused: false} : [message]));
    const tree = await renderScreen();
    await flushUntil(() => has(tree, 'chat-header-person'));
    expect(mockSheet.props.visible).toBe(false);
    expect(mockSheet.props.inChat).toBe(true);
    const header = tree.root.findAll(node => node.props.testID === 'chat-header-person' && typeof node.props.onPress === 'function')[0];
    await act(async () => header.props.onPress());
    expect(mockSheet.props.visible).toBe(true);
    expect(mockSheet.props.user.username).toBe('WildLion10');
  });

  it('a failed load leaves the name alone and the old empty state', async () => {
    mockCard.mockRejectedValue(new Error('offline'));
    mockGet.mockImplementation((url: string) =>
      Promise.resolve(String(url).endsWith('/contact') ? {paused: false} : []));
    const tree = await renderScreen();
    await flush();
    await flush();
    expect(textOf(tree, 'chat-header-name')).toBe('WildLion10');
    expect(has(tree, 'chat-header-line')).toBe(false);
    expect(has(tree, 'chat-intro-card')).toBe(false);
    expect(mockSheet.props).toBeNull();
  });

  // The header showed a letter tile for a bot while the chat list showed its
  // picture (seen on a Pixel, 2026-12-26): the picture comes from the same
  // answer, and nothing else of it is used for a bot.
  it('a bot gets its stamp, its picture, and no card', async () => {
    mockChatName = 'TriviaBot';
    mockCard.mockResolvedValue({...otter, username: 'TriviaBot', avatarUrl: '/api/avatars/bot-1'});
    mockGet.mockResolvedValue([]);
    const tree = await renderScreen();
    const pictures = () => tree.root.findAll(node =>
      typeof node.props.source?.uri === 'string' && node.props.source.uri.includes('/api/avatars/bot-1'));
    await flushUntil(() => pictures().length > 0);
    expect(mockCard).toHaveBeenCalledWith('bot-1');
    expect(pictures().length).toBeGreaterThan(0);
    expect(textOf(tree, 'chat-header-bot')).toBe('BOT');
    expect(textOf(tree, 'chat-header-line')).toBe('Trivia games · always here');
    expect(has(tree, 'chat-intro-card')).toBe(false);
    expect(mockSheet.props).toBeNull();
  });

  it('a bot whose picture cannot be loaded keeps its stamp and line', async () => {
    mockChatName = 'TriviaBot';
    mockCard.mockRejectedValue(new Error('offline'));
    mockGet.mockResolvedValue([]);
    const tree = await renderScreen();
    await flush();
    expect(textOf(tree, 'chat-header-bot')).toBe('BOT');
    expect(textOf(tree, 'chat-header-line')).toBe('Trivia games · always here');
  });
});

// A chat lays out its newest 50 messages and offers the earlier ones on request
// (mobile/src/utils/chatWindow.ts). With every shown row mounted no height is
// estimated, so the list can rest exactly at its newest message; and someone
// reading further up is told about new messages instead of being pulled down.
describe('showing the latest messages only', () => {
  let toEnd: jest.Mock;
  let toOffset: jest.SpyInstance;
  let responder: jest.SpyInstance;

  const history = (n: number) =>
    Array.from({length: n}, (_, i) => ({
      id: `m${i}`,
      senderId: i % 2 ? 'user-1' : 'bot-1',
      receiverId: i % 2 ? 'bot-1' : 'user-1',
      content: `message ${i}`,
      createdAt: new Date(Date.UTC(2026, 11, 1, 0, i)).toISOString(),
    }));

  const open = async (n: number) => {
    mockChatName = 'Sam';
    mockGet.mockResolvedValue(history(n));
    const tree = await renderScreen();
    await flushUntil(() => bubbles(tree).length > 0 || n === 0);
    return tree;
  };

  const byLabel = (tree: renderer.ReactTestRenderer, label: string | RegExp) => {
    const matches = (node: renderer.ReactTestInstance) =>
      typeof node.props.accessibilityLabel === 'string' &&
      typeof node.props.onPress === 'function' &&
      (typeof label === 'string'
        ? node.props.accessibilityLabel === label
        : label.test(node.props.accessibilityLabel));
    // A touchable is a wrapper around the component that does the work, and
    // both carry the same props: count the outer one only.
    return tree.root.findAll(node => matches(node) && !(node.parent && matches(node.parent)));
  };
  const texts = (tree: renderer.ReactTestRenderer) =>
    tree.root.findAll(n => typeof n.type === 'string' && typeof n.props.children === 'string').map(n => n.props.children);

  /** The person scrolls: the list reports where it is. */
  const scrollTo = async (tree: renderer.ReactTestRenderer, y: number, content = 9000, frame = 600) => {
    await act(async () => {
      tree.root.findByType(FlatList).props.onScroll({
        nativeEvent: {contentOffset: {x: 0, y}, layoutMeasurement: {width: 360, height: frame}, contentSize: {width: 360, height: content}},
      });
    });
  };

  beforeEach(() => {
    toEnd = jest.fn();
    responder = jest.spyOn(FlatList.prototype, 'getScrollResponder').mockReturnValue({scrollToEnd: toEnd} as any);
    toOffset = jest.spyOn(FlatList.prototype, 'scrollToOffset').mockImplementation(() => {});
    mockPost.mockResolvedValue({});
  });

  afterEach(() => {
    // A test that fails while it holds the clock must not leave the shared
    // clean-up waiting on a timer that will never fire.
    jest.useRealTimers();
    responder.mockRestore();
    toOffset.mockRestore();
  });

  it('opens on the newest 50 of a long chat, with the earlier ones on offer above them', async () => {
    const tree = await open(120);

    const shown = bubbles(tree);
    expect(shown).toHaveLength(50);
    expect(shown[0].id).toBe('m70');
    expect(shown[49].id).toBe('m119');
    expect(byLabel(tree, 'Show earlier messages')).toHaveLength(1);
  });

  it('keeps every shown row mounted, so no height is estimated', async () => {
    const tree = await open(120);
    const list = () => tree.root.findByType(FlatList);
    expect(list().props.initialNumToRender).toBeGreaterThanOrEqual(50);
    expect(list().props.maxToRenderPerBatch).toBeGreaterThanOrEqual(50);
    expect(list().props.windowSize).toBeGreaterThanOrEqual(101);

    // The list keeps its first `initialNumToRender` rows mounted wherever it
    // is scrolled to, so that number has to follow the rows shown.
    await act(async () => byLabel(tree, 'Show earlier messages')[0].props.onPress());
    expect(list().props.data).toHaveLength(100);
    expect(list().props.initialNumToRender).toBeGreaterThanOrEqual(100);
  });

  it('reveals 50 more with each tap, then marks the beginning of the conversation', async () => {
    const tree = await open(120);

    await act(async () => byLabel(tree, 'Show earlier messages')[0].props.onPress());
    expect(bubbles(tree)).toHaveLength(100);
    expect(bubbles(tree)[0].id).toBe('m20');

    await act(async () => byLabel(tree, 'Show earlier messages')[0].props.onPress());
    expect(bubbles(tree)).toHaveLength(120);
    expect(byLabel(tree, 'Show earlier messages')).toHaveLength(0);
    expect(texts(tree)).toContain('Beginning of this conversation');
  });

  it('leaves keeping the row being read in place to the list itself when earlier ones are revealed', async () => {
    const tree = await open(120);
    const list = () => tree.root.findByType(FlatList);
    // The platform keeps the first row on screen where it is as it mounts the
    // rows above. A scroll sent from the screen after the list reports its new
    // height lost that race on a phone one time in six (it arrived before the
    // rows were mounted and was cut short), and showed the wrong rows meanwhile.
    expect(list().props.maintainVisibleContentPosition).toEqual({minIndexForVisible: 0});

    await act(async () => list().props.onContentSizeChange(0, 4000));
    await scrollTo(tree, 0, 4000);
    toEnd.mockClear();
    toOffset.mockClear();

    await act(async () => byLabel(tree, 'Show earlier messages')[0].props.onPress());
    // The 50 earlier rows are laid out above: the list is 3,900 px taller.
    await act(async () => list().props.onContentSizeChange(0, 7900));
    // A message arrives a moment later: one more row, below.
    await emitWs({id: 'new-1', senderId: 'bot-1', receiverId: 'user-1', content: 'hello', createdAt: new Date(Date.UTC(2026, 11, 2)).toISOString()});
    await act(async () => list().props.onContentSizeChange(0, 7980));

    expect(bubbles(tree)).toHaveLength(101);
    expect(toOffset).not.toHaveBeenCalled();
    expect(toEnd).not.toHaveBeenCalled();
  });

  it('shows nothing above a chat that fits in the first 50', async () => {
    const tree = await open(50);
    expect(bubbles(tree)).toHaveLength(50);
    expect(byLabel(tree, 'Show earlier messages')).toHaveLength(0);
    expect(texts(tree)).not.toContain('Beginning of this conversation');
  });

  it('stays one page long at the newest message: the oldest row leaves as a new one arrives', async () => {
    const tree = await open(120);

    await emitWs({id: 'new-1', senderId: 'bot-1', receiverId: 'user-1', content: 'hello', createdAt: new Date(Date.UTC(2026, 11, 2)).toISOString()});

    const shown = bubbles(tree);
    expect(shown).toHaveLength(50);
    expect(shown[0].id).toBe('m71');
    expect(shown[49].id).toBe('new-1');
  });

  it('does not pull down someone reading further up, and tells them something new is below', async () => {
    const tree = await open(120);
    await scrollTo(tree, 1200); // far from the end of a 9,000 px list
    jest.useFakeTimers();
    toEnd.mockClear();

    await act(async () => {
      mockWs.handlers.forEach(h => h({id: 'new-1', senderId: 'bot-1', receiverId: 'user-1', content: 'hello', createdAt: new Date(Date.UTC(2026, 11, 2)).toISOString()}));
    });
    await act(async () => {
      jest.advanceTimersByTime(1000);
    });

    expect(toEnd).not.toHaveBeenCalled();
    // Nothing above moved: the list only grew below.
    expect(bubbles(tree)).toHaveLength(51);
    expect(bubbles(tree)[0].id).toBe('m70');
    expect(byLabel(tree, '1 new message. Go to the newest')).toHaveLength(1);

    await act(async () => {
      mockWs.handlers.forEach(h => h({id: 'new-2', senderId: 'bot-1', receiverId: 'user-1', content: 'again', createdAt: new Date(Date.UTC(2026, 11, 2, 0, 1)).toISOString()}));
    });
    await act(async () => {
      jest.advanceTimersByTime(1000);
    });
    expect(byLabel(tree, '2 new messages. Go to the newest')).toHaveLength(1);

    // The same message delivered again (a reconnect does that) is not a third.
    await act(async () => {
      mockWs.handlers.forEach(h => h({id: 'new-2', senderId: 'bot-1', receiverId: 'user-1', content: 'again', createdAt: new Date(Date.UTC(2026, 11, 2, 0, 1)).toISOString()}));
    });
    await act(async () => {
      jest.advanceTimersByTime(1000);
    });
    expect(byLabel(tree, '2 new messages. Go to the newest')).toHaveLength(1);
    expect(bubbles(tree)).toHaveLength(52);

    // A tap takes them there, and the marker is gone once they are at the end.
    await act(async () => byLabel(tree, /Go to the newest/)[0].props.onPress());
    expect(toEnd).toHaveBeenCalled();
    jest.useRealTimers();
    await scrollTo(tree, 8400);
    expect(byLabel(tree, /Go to the newest/)).toHaveLength(0);
  });

  const botSays = (id: string, minute: number) => ({
    id, senderId: 'bot-1', receiverId: 'user-1', content: id, createdAt: new Date(Date.UTC(2026, 11, 2, 0, minute)).toISOString(),
  });
  const sentReply = (content: string) => (url: string) => Promise.resolve(url === '/api/messages'
    ? {id: 'sent-1', senderId: 'user-1', receiverId: 'bot-1', content, createdAt: new Date(Date.UTC(2026, 11, 2)).toISOString()}
    : {});

  it('follows a message that arrives while the list is still on its way to the newest one', async () => {
    const tree = await open(120);
    await scrollTo(tree, 8400); // at the end of a 9,000 px list
    jest.useFakeTimers();
    mockPost.mockImplementation(sentReply('3'));
    await act(async () => mockInput.onSend('3'));
    await act(async () => {
      jest.advanceTimersByTime(150); // the animated pass to the end has begun
    });
    // Half-way there the list reports a place short of its end.
    await scrollTo(tree, 8200, 9100);
    toEnd.mockClear();

    await act(async () => {
      mockWs.handlers.forEach(h => h(botSays('answer', 1)));
    });
    await act(async () => {
      jest.advanceTimersByTime(200);
    });

    expect(toEnd).toHaveBeenCalled();
    expect(byLabel(tree, /Go to the newest/)).toHaveLength(0);
    expect(bubbles(tree)).toHaveLength(50);
    expect(bubbles(tree)[49].id).toBe('answer');
  });

  it('is still at the newest message between a message arriving and the pass to it', async () => {
    const tree = await open(120);
    // Let the passes made as the chat opened run out (real time), so that
    // nothing but this test's own events says where the list is heading.
    await act(async () => {
      await new Promise<void>(resolve => setTimeout(resolve, 450));
    });
    await scrollTo(tree, 8400); // at the end
    jest.useFakeTimers();
    await act(async () => {
      jest.advanceTimersByTime(2000); // long after the chat was opened
    });
    toEnd.mockClear();

    // A message arrives. As its row comes in and the oldest row leaves, the
    // list reports a place short of its new end, before the pass to the end
    // has been made.
    await act(async () => {
      mockWs.handlers.forEach(h => h(botSays('first', 1)));
    });
    await act(async () => {
      jest.advanceTimersByTime(20); // its row is in; the pass to it is not due yet
    });
    expect(bubbles(tree)[49].id).toBe('first');
    expect(toEnd).not.toHaveBeenCalled();
    await scrollTo(tree, 8250, 9000);
    // A second message follows at once (a bot sends two in a row).
    await act(async () => {
      mockWs.handlers.forEach(h => h(botSays('second', 2)));
    });
    await act(async () => {
      jest.advanceTimersByTime(20); // its row is in, still before the pass
    });
    expect(byLabel(tree, /Go to the newest/)).toHaveLength(0);
    expect(bubbles(tree)).toHaveLength(50);
    expect(bubbles(tree)[49].id).toBe('second');

    await act(async () => {
      jest.advanceTimersByTime(300);
    });
    expect(toEnd).toHaveBeenCalled();
    expect(byLabel(tree, /Go to the newest/)).toHaveLength(0);
    expect(bubbles(tree)).toHaveLength(50);
  });

  it('believes where a scroll came to rest, not only the reports on the way', async () => {
    const tree = await open(120);
    const list = tree.root.findByType(FlatList);
    // Android leaves out reports that come too soon after the last one, so
    // the last report of a scroll can be one from before it stopped.
    expect(list.props.scrollEventThrottle).toBeLessThanOrEqual(16);

    await scrollTo(tree, 1200); // reading further up
    const rest = {nativeEvent: {contentOffset: {x: 0, y: 8400}, layoutMeasurement: {width: 360, height: 600}, contentSize: {width: 360, height: 9000}}};
    await act(async () => list.props.onMomentumScrollEnd(rest));
    jest.useFakeTimers();
    toEnd.mockClear();

    await act(async () => {
      mockWs.handlers.forEach(h => h(botSays('hello', 1)));
    });
    await act(async () => {
      jest.advanceTimersByTime(20); // the row is in
    });
    await act(async () => {
      jest.advanceTimersByTime(200);
    });
    expect(toEnd).toHaveBeenCalled();
    expect(byLabel(tree, /Go to the newest/)).toHaveLength(0);

    // The same for the end of a drag.
    jest.useRealTimers();
    await scrollTo(tree, 1200);
    await act(async () => list.props.onScrollEndDrag(rest));
    jest.useFakeTimers();
    toEnd.mockClear();
    await act(async () => {
      mockWs.handlers.forEach(h => h(botSays('again', 2)));
    });
    await act(async () => {
      jest.advanceTimersByTime(20); // the row is in
    });
    await act(async () => {
      jest.advanceTimersByTime(200);
    });
    expect(toEnd).toHaveBeenCalled();
  });

  it('does not pull down someone reading further up when the keyboard or the reply bar changes the frame', async () => {
    const tree = await open(120);
    const list = tree.root.findByType(FlatList);
    await scrollTo(tree, 1200);
    jest.useFakeTimers();
    toEnd.mockClear();

    await act(async () => {
      list.props.onLayout({nativeEvent: {layout: {x: 0, y: 0, width: 360, height: 400}}});
    });
    await act(async () => {
      jest.advanceTimersByTime(600);
    });
    expect(toEnd).not.toHaveBeenCalled();

    // At the newest message the same change keeps it in view.
    jest.useRealTimers();
    await scrollTo(tree, 8400);
    jest.useFakeTimers();
    await act(async () => {
      list.props.onLayout({nativeEvent: {layout: {x: 0, y: 0, width: 360, height: 300}}});
    });
    expect(toEnd).toHaveBeenCalled();
  });

  /** The chat is loaded again from the server (a reconnect does that), with `rows` as the reply. */
  const reload = async (rows: unknown[]) => {
    mockGet.mockResolvedValue(rows);
    await act(async () => {
      mounted[mounted.length - 1].queryClient.invalidateQueries({queryKey: ['messages', 'bot-1']});
    });
    for (let i = 0; i < 6; i++) {
      await act(async () => {
        jest.advanceTimersByTime(10);
      });
    }
  };
  /** Long enough after opening that nothing from the opening is still in play. */
  const longAfterOpening = async () => {
    await act(async () => {
      await new Promise<void>(resolve => setTimeout(resolve, 450));
    });
    jest.useFakeTimers();
    await act(async () => {
      jest.advanceTimersByTime(2000);
    });
  };

  it('follows a message that comes with a reload of the chat, not only one that comes live', async () => {
    const tree = await open(120);
    await scrollTo(tree, 8400); // at the end
    await longAfterOpening();
    toEnd.mockClear();

    // The connection was down when the message was sent: it comes with the
    // reload that follows the reconnect.
    await reload([...history(120), botSays('while-away', 1)]);
    expect(bubbles(tree)[49].id).toBe('while-away');
    await act(async () => tree.root.findByType(FlatList).props.onContentSizeChange(0, 9080));
    await act(async () => {
      jest.advanceTimersByTime(300);
    });

    expect(toEnd).toHaveBeenCalled();
    expect(byLabel(tree, /Go to the newest/)).toHaveLength(0);
    expect(bubbles(tree)).toHaveLength(50);
  });

  it('counts a reloaded message for someone reading further up, also when the chat holds as many as the server gives', async () => {
    const tree = await open(500);
    expect(bubbles(tree)[0].id).toBe('m450');
    await scrollTo(tree, 1200); // reading further up
    await longAfterOpening();
    toEnd.mockClear();

    // The server returns its newest 500: the oldest is gone, a new one is there.
    await reload([...history(500).slice(1), botSays('while-away', 1)]);

    expect(toEnd).not.toHaveBeenCalled();
    expect(byLabel(tree, '1 new message. Go to the newest')).toHaveLength(1);
    // The rows being read are the same rows: one more below them.
    expect(bubbles(tree)).toHaveLength(51);
    expect(bubbles(tree)[0].id).toBe('m450');
    expect(bubbles(tree)[50].id).toBe('while-away');
  });

  it('still follows after a quote was tapped whose original is already in view', async () => {
    mockChatName = 'Sam';
    const rows: any[] = history(6);
    rows[5] = {...rows[5], replyToId: 'm3', replyTo: {id: 'm3', senderId: 'user-1', preview: 'message 3', kind: 'text'}};
    mockGet.mockResolvedValue(rows);
    const tree = await renderScreen();
    await flushUntil(() => bubbles(tree).length === 6);
    const toIndex = jest.spyOn(FlatList.prototype, 'scrollToIndex').mockImplementation(() => {});
    await longAfterOpening();

    // The whole chat fits the screen: going to the original moves nothing,
    // so no scroll report follows the tap.
    const newest = tree.root
      .findAll(n => typeof n.type !== 'string' && n.props.message?.id === 'm5' && 'isOwnMessage' in n.props)[0];
    await act(async () => newest.props.onPressQuote());
    await act(async () => {
      jest.advanceTimersByTime(2000);
    });
    toEnd.mockClear();

    await act(async () => {
      mockWs.handlers.forEach(h => h(botSays('next', 1)));
    });
    await act(async () => {
      jest.advanceTimersByTime(300);
    });

    expect(toEnd).toHaveBeenCalled();
    expect(byLabel(tree, /Go to the newest/)).toHaveLength(0);
    toIndex.mockRestore();
  });

  it('shows the rows back to a quoted original that is further up than the page, and goes to it', async () => {
    mockChatName = 'Sam';
    const rows: any[] = history(120);
    // The newest message answers one from long before.
    rows[119] = {...rows[119], replyToId: 'm10', replyTo: {id: 'm10', senderId: 'bot-1', preview: 'message 10', kind: 'text'}};
    mockGet.mockResolvedValue(rows);
    const tree = await renderScreen();
    await flushUntil(() => bubbles(tree).length > 0);
    expect(bubbles(tree)[0].id).toBe('m70');

    const toIndex = jest.spyOn(FlatList.prototype, 'scrollToIndex').mockImplementation(() => {});
    jest.useFakeTimers();
    toEnd.mockClear();
    const newest = tree.root
      .findAll(n => typeof n.type !== 'string' && n.props.message?.id === 'm119' && 'isOwnMessage' in n.props)[0];
    await act(async () => newest.props.onPressQuote());
    await act(async () => {
      jest.advanceTimersByTime(200);
    });

    expect(bubbles(tree)).toHaveLength(110);
    expect(bubbles(tree)[0].id).toBe('m10');
    expect(toIndex).toHaveBeenLastCalledWith({index: 0, viewPosition: 0.5, animated: true});
    // Going to the original is not undone by a pass to the newest message.
    expect(toEnd).not.toHaveBeenCalled();
    toIndex.mockRestore();
    jest.useRealTimers();
  });

  it('takes you to the newest message when you send one yourself, wherever you were reading', async () => {
    const tree = await open(120);
    await scrollTo(tree, 1200);
    jest.useFakeTimers();
    toEnd.mockClear();

    // The server answers a send with the stored message.
    mockPost.mockImplementation((url: string) => Promise.resolve(url === '/api/messages'
      ? {id: 'sent-1', senderId: 'user-1', receiverId: 'bot-1', content: 'on my way', createdAt: new Date(Date.UTC(2026, 11, 2)).toISOString()}
      : {}));
    await act(async () => mockInput.onSend('on my way'));
    await act(async () => {
      jest.advanceTimersByTime(20); // the row is in
    });
    await act(async () => {
      jest.advanceTimersByTime(200);
    });

    expect(toEnd).toHaveBeenCalled();
    expect(byLabel(tree, /Go to the newest/)).toHaveLength(0);
    // At the newest message again: one page, ending with what was sent.
    expect(bubbles(tree)).toHaveLength(50);
    expect(bubbles(tree)[49].content).toBe('on my way');
    jest.useRealTimers();
  });
});

// A live connection that has gone quiet is replaced, and the chat loaded again,
// while the send that revealed it may still be on its way (2027-01-01).
describe('ChatScreen on a connection that stalls', () => {
  it('has the live connection checked on every send, and not before', async () => {
    mockGet.mockResolvedValue([]);
    mockPost.mockImplementation((url: string) =>
      url === '/api/messages' ? deferred<any>().promise : Promise.resolve({}),
    );
    await renderScreen();
    expect(mockWs.checkConnection).not.toHaveBeenCalled();
    await act(async () => {
      mockInput.onSend('hello');
    });
    expect(mockWs.checkConnection).toHaveBeenCalledTimes(1);
  });

  const reloadWhileSending = async (reloaded: unknown[]) => {
    mockGet.mockResolvedValue([]);
    const send = deferred<any>();
    mockPost.mockImplementation((url: string) =>
      url === '/api/messages' ? send.promise : Promise.resolve({}),
    );
    const tree = await renderScreen();
    await act(async () => {
      mockInput.onSend('3');
    });
    mockGet.mockResolvedValue(reloaded);
    await act(async () => {
      await mounted[0].queryClient.invalidateQueries({queryKey: ['messages']});
    });
    await flush();
    return {tree, send};
  };
  const own = {id: 'srv-1', senderId: 'user-1', receiverId: 'bot-1', content: '3', createdAt: new Date().toISOString()};

  it('keeps a message that is still being sent when the chat is loaded again', async () => {
    const {tree, send} = await reloadWhileSending([]);
    expect(bubbles(tree).map(b => b.content)).toEqual(['3']);
    send.resolve(own);
    await flushUntil(() => bubbles(tree).some(b => b.id === 'srv-1'));
    expect(bubbles(tree).map(b => b.id)).toEqual(['srv-1']);
  });

  it('shows it once when the server already has it, with the reply below', async () => {
    const reply = {id: 'bot-9', senderId: 'bot-1', receiverId: 'user-1', content: 'Correct', createdAt: new Date(Date.now() + 50).toISOString()};
    const {tree, send} = await reloadWhileSending([own, reply]);
    expect(bubbles(tree).map(b => b.id)).toEqual(['srv-1', 'bot-9']);
    send.resolve(own);
    await flush();
    expect(bubbles(tree).map(b => b.id)).toEqual(['srv-1', 'bot-9']);
  });
});
