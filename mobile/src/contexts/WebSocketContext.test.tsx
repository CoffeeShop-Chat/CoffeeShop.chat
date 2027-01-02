import React from 'react';
import renderer, {act} from 'react-test-renderer';

// ── Mocks (all references from a jest.mock factory must be `mock`-prefixed) ──
let mockUser: {id: string; username: string; interests: string[]} | null = {
  id: 'u1',
  username: 'tester',
  interests: [],
};
const mockLogout = jest.fn();
jest.mock('./UserContext', () => ({
  useUser: () => ({user: mockUser, logout: mockLogout}),
}));

const mockCookieGet = jest.fn();
jest.mock('@react-native-cookies/cookies', () => ({
  __esModule: true,
  default: {get: (...args: unknown[]) => mockCookieGet(...args)},
}));

let mockAppStateListener: ((s: string) => void) | null = null;
let mockAppStateCurrent = 'active';
const mockAppStateRemove = jest.fn();
jest.mock('react-native', () => ({
  AppState: {
    get currentState() {
      return mockAppStateCurrent;
    },
    addEventListener: (_type: string, handler: (s: string) => void) => {
      mockAppStateListener = handler;
      return {remove: mockAppStateRemove};
    },
  },
  Platform: {OS: 'ios'},
}));

let mockServer = 'https://coffeeshop.chat';
jest.mock('@services/serverStore', () => ({
  getActiveServer: () => mockServer,
}));

const mockInvalidate = jest.fn();
jest.mock('@services/queryClient', () => ({
  queryClient: {invalidateQueries: (...args: unknown[]) => mockInvalidate(...args)},
}));

import {WebSocketProvider, useWebSocket} from './WebSocketContext';

// ── Controllable fake WebSocket ─────────────────────────────────────────────
class FakeWS {
  static OPEN = 1;
  static instances: FakeWS[] = [];
  url: string;
  readyState = 0;
  onopen: (() => void) | null = null;
  onmessage: ((e: {data: string}) => void) | null = null;
  onclose: ((e: {code: number; reason: string}) => void) | null = null;
  onerror: ((e: unknown) => void) | null = null;
  send = jest.fn();
  close = jest.fn(() => {
    this.readyState = 3;
  });
  constructor(url: string) {
    this.url = url;
    FakeWS.instances.push(this);
  }
  driveOpen() {
    this.readyState = 1;
    this.onopen?.();
  }
  driveMessage(obj: unknown) {
    this.onmessage?.({data: JSON.stringify(obj)});
  }
  driveClose(code = 1006, reason = '') {
    this.readyState = 3;
    this.onclose?.({code, reason});
  }
}

let ctx: ReturnType<typeof useWebSocket> | undefined;
function Capture() {
  ctx = useWebSocket();
  return null;
}

const flush = async () => {
  await act(async () => {});
};
const advance = async (ms: number) => {
  await act(async () => {
    jest.advanceTimersByTime(ms);
  });
};
const last = () => FakeWS.instances[FakeWS.instances.length - 1];
const driveOpenLast = async () => {
  await act(async () => {
    last().driveOpen();
  });
};
const driveCloseLast = async () => {
  await act(async () => {
    last().driveClose();
  });
};
const driveMessageLast = async (obj: unknown) => {
  await act(async () => {
    last().driveMessage(obj);
  });
};

let currentTree: renderer.ReactTestRenderer | null = null;
const mount = async () => {
  let tree!: renderer.ReactTestRenderer;
  await act(async () => {
    tree = renderer.create(
      <WebSocketProvider>
        <Capture />
      </WebSocketProvider>,
    );
  });
  currentTree = tree;
  await flush();
  return tree;
};

// Parse the component's "Reconnecting in <ms>ms" log to observe backoff delays.
const reconnectDelays = () =>
  (console.log as jest.Mock).mock.calls
    .map(([msg]) => (typeof msg === 'string' ? /Reconnecting in (\d+)ms/.exec(msg) : null))
    .filter((m): m is RegExpExecArray => m !== null)
    .map(m => Number(m[1]));

beforeEach(() => {
  jest.useFakeTimers();
  FakeWS.instances = [];
  (globalThis as unknown as {WebSocket: typeof FakeWS}).WebSocket = FakeWS;
  mockUser = {id: 'u1', username: 'tester', interests: []};
  mockLogout.mockClear();
  mockInvalidate.mockClear();
  mockAppStateRemove.mockClear();
  mockAppStateListener = null;
  mockAppStateCurrent = 'active';
  mockCookieGet.mockReset().mockResolvedValue({sessionToken: {value: 'tok'}});
  mockServer = 'https://coffeeshop.chat';
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  // Unmount so a lingering component's timers/AppState listener can't bleed
  // into the next test.
  if (currentTree) {
    act(() => {
      currentTree!.unmount();
    });
    currentTree = null;
  }
  act(() => {
    jest.runOnlyPendingTimers();
  });
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('WebSocketContext uses the active server', () => {
  it("opens that server's socket with that server's session token", async () => {
    await mount();
    expect(mockCookieGet).toHaveBeenCalledWith('https://coffeeshop.chat');
    expect(last().url).toBe('wss://coffeeshop.chat/ws?token=tok');
  });

  it('follows the server store to another server', async () => {
    mockServer = 'https://chat.example.org:8443';
    await mount();
    expect(mockCookieGet).toHaveBeenCalledWith('https://chat.example.org:8443');
    expect(last().url).toBe('wss://chat.example.org:8443/ws?token=tok');
  });
});

describe('WebSocketContext lifecycle', () => {
  it('connects with the session token and reports connected + authenticated', async () => {
    await mount();
    expect(FakeWS.instances).toHaveLength(1);
    expect(last().url).toContain('token=tok');

    await driveOpenLast();
    expect(ctx?.isConnected).toBe(true);
    expect(ctx?.connectionStatus).toBe('connected');

    // authenticated frame must not throw and keeps the connection
    await driveMessageLast({type: 'authenticated'});
    expect(ctx?.connectionStatus).toBe('connected');
  });

  it('reports failed and opens no socket when there is no session token', async () => {
    mockCookieGet.mockResolvedValue({});
    await mount();
    expect(FakeWS.instances).toHaveLength(0);
    expect(ctx?.connectionStatus).toBe('failed');
  });

  it('logs out and stops reconnecting on an Invalid session error frame', async () => {
    await mount();
    await driveOpenLast();
    await driveMessageLast({type: 'error', message: 'Invalid session'});
    expect(mockLogout).toHaveBeenCalledTimes(1);

    await driveCloseLast();
    expect(ctx?.connectionStatus).toBe('disconnected');

    // No reconnect should be scheduled — advancing well past any backoff
    // creates no new socket.
    await advance(120000);
    expect(FakeWS.instances).toHaveLength(1);
  });

  it('stops reconnecting on a policy close (1008 — e.g. a ban), not just auth frames', async () => {
    await mount();
    await driveOpenLast();
    // A ban closes with 1008 but its error message isn't one of the two auth
    // strings, so sessionInvalidRef stays false — the close code must be what
    // stops the retry, or a banned client would hammer the server forever.
    await act(async () => {
      last().driveClose(1008, 'Account banned');
    });
    expect(ctx?.connectionStatus).toBe('disconnected');
    await advance(120000);
    expect(FakeWS.instances).toHaveLength(1);
  });

  it('does not log out on a non-terminal error frame (keeps the live socket)', async () => {
    await mount();
    await driveOpenLast();
    await driveMessageLast({type: 'error', message: 'Rate limit exceeded'});
    expect(mockLogout).not.toHaveBeenCalled();
    expect(ctx?.connectionStatus).toBe('connected');
  });

  it('retries forever — well past the old 10-attempt cap, never giving up', async () => {
    await mount();
    // 15 consecutive open→close cycles that never authenticate; the old code
    // would have hit 'failed' at 10. Each cycle must schedule and fire a retry.
    for (let i = 0; i < 15; i++) {
      await driveOpenLast();
      await driveCloseLast();
      expect(ctx?.connectionStatus).toBe('reconnecting');
      await advance(120000); // fire the backoff timer → a new socket
      expect(FakeWS.instances).toHaveLength(i + 2);
    }
    expect(ctx?.connectionStatus).not.toBe('failed');
  });

  it('grows the backoff across consecutive failures', async () => {
    await mount();
    for (let i = 0; i < 4; i++) {
      await driveOpenLast();
      await driveCloseLast();
      await advance(120000);
    }
    const delays = reconnectDelays();
    expect(delays.length).toBeGreaterThanOrEqual(4);
    // Even with ±25% jitter, an exponential base (1s,2s,4s,8s) means a later
    // delay dwarfs the first.
    expect(delays[3]).toBeGreaterThan(delays[0]);
  });

  it('resets the backoff after a server-confirmed authenticate', async () => {
    await mount();
    // Grow the backoff with a couple of un-authenticated failures.
    for (let i = 0; i < 3; i++) {
      await driveOpenLast();
      await driveCloseLast();
      await advance(120000);
    }
    const grown = reconnectDelays().slice(-1)[0];

    // A successful, authenticated connection then a drop should schedule from
    // the base delay again, not the grown one.
    await driveOpenLast();
    await driveMessageLast({type: 'authenticated'});
    await driveCloseLast();
    const afterAuth = reconnectDelays().slice(-1)[0];

    expect(afterAuth).toBeLessThan(grown);
  });

  it('reconnects immediately on foreground while a backoff retry is pending', async () => {
    await mount();
    await driveOpenLast();
    await driveCloseLast();
    expect(ctx?.connectionStatus).toBe('reconnecting');
    expect(FakeWS.instances).toHaveLength(1);

    // Foreground → reconnect NOW, without advancing the backoff timer.
    await act(async () => {
      mockAppStateListener?.('active');
    });
    await flush();
    expect(FakeWS.instances).toHaveLength(2);

    // The pending backoff timer must have been cancelled — advancing well past
    // it (but not past the limit on an unanswered attempt) creates no third.
    await advance(14_000);
    expect(FakeWS.instances).toHaveLength(2);
  });

  it('reconnects when a foreground event arrives in the same tick as the close', async () => {
    await mount();
    await driveOpenLast();
    // Close and foreground within a single act, before any passive-effect
    // flush. The status ref must already read 'reconnecting' (written
    // synchronously by setStatus) so the foreground handler reconnects
    // immediately instead of reading a stale 'connected' and waiting out the
    // backoff.
    await act(async () => {
      last().driveClose(1006, '');
      mockAppStateListener?.('active');
    });
    await flush();
    expect(FakeWS.instances).toHaveLength(2);
  });

  it('does not reconnect on foreground while connected', async () => {
    await mount();
    await driveOpenLast();
    expect(ctx?.connectionStatus).toBe('connected');

    await act(async () => {
      mockAppStateListener?.('active');
    });
    await flush();
    expect(FakeWS.instances).toHaveLength(1);
  });

  it('does not stack a second socket on a rapid double foreground event', async () => {
    await mount();
    await driveOpenLast();
    await driveCloseLast(); // → 'reconnecting'

    // Two 'active' events before the async connect resolves: connectingRef must
    // let only the first through.
    await act(async () => {
      mockAppStateListener?.('active');
      mockAppStateListener?.('active');
    });
    await flush();
    expect(FakeWS.instances).toHaveLength(2);
  });

  it('removes the AppState listener, closes the socket, and stops reconnecting on unmount', async () => {
    const tree = await mount();
    await driveOpenLast();
    const socket = last();

    await act(async () => {
      tree.unmount();
    });
    currentTree = null; // afterEach must not unmount again
    expect(mockAppStateRemove).toHaveBeenCalled();
    expect(socket.close).toHaveBeenCalled(); // socketRef closes it on teardown

    // No reconnect fires after teardown.
    const before = FakeWS.instances.length;
    await advance(120000);
    expect(FakeWS.instances).toHaveLength(before);
  });

  it('does not create an orphan socket when torn down during the cookie read', async () => {
    // Hold the cookie read pending so the connect is mid-await at unmount.
    let resolveCookie!: (v: unknown) => void;
    mockCookieGet.mockReturnValue(
      new Promise(resolve => {
        resolveCookie = resolve;
      }),
    );
    const tree = await mount();
    expect(FakeWS.instances).toHaveLength(0); // still awaiting the cookie

    await act(async () => {
      tree.unmount();
    });
    currentTree = null;

    // Cookie resolves after teardown — the isCleaningUp re-check must prevent
    // the socket from ever being created.
    await act(async () => {
      resolveCookie({sessionToken: {value: 'tok'}});
    });
    expect(FakeWS.instances).toHaveLength(0);
  });

  it('tears down the socket when the user logs out (user becomes null)', async () => {
    const tree = await mount();
    await driveOpenLast();
    const socket = last();

    mockUser = null;
    await act(async () => {
      tree.update(
        <WebSocketProvider>
          <Capture />
        </WebSocketProvider>,
      );
    });
    expect(socket.close).toHaveBeenCalled();
    expect(ctx?.connectionStatus).toBe('disconnected');
  });
});

// The server pushes a new message only when it believes the app is not on
// screen. A phone keeps its connection after the app leaves the screen, so the
// app has to say so (server/pushPresence.ts).
describe('WebSocketContext tells the server whether the app is on screen', () => {
  const appStateFrames = (ws: FakeWS) =>
    ws.send.mock.calls
      .map(([frame]) => JSON.parse(frame as string))
      .filter((frame: {type: string}) => frame.type === 'appState');
  const appStateChange = async (state: string) => {
    mockAppStateCurrent = state;
    await act(async () => {
      mockAppStateListener?.(state);
    });
  };

  it('says nothing while the app stays on screen', async () => {
    await mount();
    await driveOpenLast();
    await driveMessageLast({type: 'authenticated'});
    expect(appStateFrames(last())).toEqual([]);
  });

  it('reports leaving the screen and coming back', async () => {
    await mount();
    await driveOpenLast();
    await driveMessageLast({type: 'authenticated'});

    await appStateChange('background');
    expect(appStateFrames(last())).toEqual([{type: 'appState', active: false}]);

    await appStateChange('active');
    expect(appStateFrames(last())).toEqual([
      {type: 'appState', active: false},
      {type: 'appState', active: true},
    ]);
  });

  it('counts the in-between "inactive" state as off screen, and does not repeat itself', async () => {
    await mount();
    await driveOpenLast();
    await driveMessageLast({type: 'authenticated'});

    await appStateChange('inactive');
    await appStateChange('background');
    expect(appStateFrames(last())).toEqual([{type: 'appState', active: false}]);
  });

  it('tells a connection made while the app is off screen, once the server has let it in', async () => {
    mockAppStateCurrent = 'background';
    await mount();
    await driveOpenLast();
    // Before "authenticated" the server is not listening yet.
    expect(appStateFrames(last())).toEqual([]);
    await driveMessageLast({type: 'authenticated'});
    expect(appStateFrames(last())).toEqual([{type: 'appState', active: false}]);
  });

  it('waits for the server to let it in before reporting a change', async () => {
    await mount();
    await driveOpenLast();
    await appStateChange('background');
    expect(appStateFrames(last())).toEqual([]);
    await driveMessageLast({type: 'authenticated'});
    expect(appStateFrames(last())).toEqual([{type: 'appState', active: false}]);
  });

  it('tells a new connection again after the old one dropped while off screen', async () => {
    await mount();
    await driveOpenLast();
    await driveMessageLast({type: 'authenticated'});
    await appStateChange('background');

    await driveCloseLast();
    await advance(2000);
    await flush();
    expect(FakeWS.instances).toHaveLength(2);
    await driveOpenLast();
    await driveMessageLast({type: 'authenticated'});
    expect(appStateFrames(last())).toEqual([{type: 'appState', active: false}]);
  });
});

describe('WebSocketContext passes on a live read notice', () => {
  it('hands the reader to every listener, and stops after unsubscribing', async () => {
    await mount();
    await driveOpenLast();
    await driveMessageLast({type: 'authenticated'});
    const seen: string[] = [];
    const unsubscribe = ctx!.onMessagesRead(readerId => seen.push(readerId));

    await driveMessageLast({type: 'messagesRead', readerId: 'u2'});
    expect(seen).toEqual(['u2']);

    unsubscribe();
    await driveMessageLast({type: 'messagesRead', readerId: 'u3'});
    expect(seen).toEqual(['u2']);
  });

  it('ignores a notice that does not name a reader', async () => {
    await mount();
    await driveOpenLast();
    await driveMessageLast({type: 'authenticated'});
    const seen: unknown[] = [];
    ctx!.onMessagesRead(readerId => seen.push(readerId));

    await driveMessageLast({type: 'messagesRead'});
    await driveMessageLast({type: 'messagesRead', readerId: 42});
    await driveMessageLast({type: 'messagesRead', readerId: ''});
    expect(seen).toEqual([]);
  });
});

describe('WebSocketContext carries "is typing" both ways', () => {
  const typingFrames = (ws: FakeWS) =>
    ws.send.mock.calls
      .map(([frame]) => JSON.parse(frame as string))
      .filter((frame: {type: string}) => frame.type === 'typing');

  it('sends it once the server has let the connection in', async () => {
    await mount();
    await driveOpenLast();
    act(() => ctx!.sendTyping('u2', true));
    expect(typingFrames(last())).toEqual([]);

    await driveMessageLast({type: 'authenticated'});
    act(() => ctx!.sendTyping('u2', true));
    act(() => ctx!.sendTyping('u2', false));
    expect(typingFrames(last())).toEqual([
      {type: 'typing', receiverId: 'u2', active: true},
      {type: 'typing', receiverId: 'u2', active: false},
    ]);
  });

  it('hands an incoming signal to listeners, and stops after unsubscribing', async () => {
    await mount();
    await driveOpenLast();
    await driveMessageLast({type: 'authenticated'});
    const seen: string[] = [];
    const unsubscribe = ctx!.onTyping((senderId, active) => seen.push(`${senderId}:${active}`));

    await driveMessageLast({type: 'typing', senderId: 'u2', active: true});
    await driveMessageLast({type: 'typing', senderId: 'u2', active: false});
    expect(seen).toEqual(['u2:true', 'u2:false']);

    unsubscribe();
    await driveMessageLast({type: 'typing', senderId: 'u2', active: true});
    expect(seen).toHaveLength(2);
  });

  it('ignores a signal that does not name a sender', async () => {
    await mount();
    await driveOpenLast();
    await driveMessageLast({type: 'authenticated'});
    const seen: unknown[] = [];
    ctx!.onTyping(senderId => seen.push(senderId));

    await driveMessageLast({type: 'typing'});
    await driveMessageLast({type: 'typing', senderId: 7, active: true});
    expect(seen).toEqual([]);
  });
});

describe('a friend request, its acceptance or its withdrawal by the other person', () => {
  const connected = async () => {
    await mount();
    await driveOpenLast();
    await driveMessageLast({type: 'authenticated'});
  };
  const keys = () => mockInvalidate.mock.calls.map(([arg]) => arg.queryKey);

  it('reads the friend state with that person and both lists again, at once', async () => {
    await connected();
    await driveMessageLast({type: 'friendsChanged', userId: 'u2'});
    expect(keys()).toEqual([['friend-status', 'u2'], ['friends'], ['friend-requests']]);
  });

  // Without a name the key would match every row of Discover: one request each.
  it('does nothing when the event names nobody', async () => {
    await connected();
    await driveMessageLast({type: 'friendsChanged'});
    await driveMessageLast({type: 'friendsChanged', userId: ''});
    await driveMessageLast({type: 'friendsChanged', userId: 7});
    expect(keys()).toEqual([]);
  });
});

describe('catching up after a lost connection', () => {
  // A message that arrived while the connection was down never reached the open
  // chat: only coming back to the app loaded it.
  it('reloads the chats on a reconnect, not on the first connection', async () => {
    await mount();
    await driveOpenLast();
    await driveMessageLast({type: 'authenticated'});
    await advance(2000);
    expect(mockInvalidate).not.toHaveBeenCalled();

    await driveCloseLast();
    await advance(5000);
    await driveOpenLast();
    await driveMessageLast({type: 'authenticated'});
    await advance(2000);
    const keys = mockInvalidate.mock.calls.map(([arg]) => arg.queryKey[0]);
    expect(keys.sort()).toEqual(['conversations', 'friend-requests', 'friends', 'messages', 'unread-count']);
  });

  it('does so at most once in 15 seconds, however often the connection drops', async () => {
    await mount();
    await driveOpenLast();
    await driveMessageLast({type: 'authenticated'});
    const reconnect = async () => {
      await driveCloseLast();
      await advance(3000);
      await driveOpenLast();
      await driveMessageLast({type: 'authenticated'});
    };
    const reloads = () => mockInvalidate.mock.calls.filter(([arg]) => arg.queryKey[0] === 'messages').length;
    await reconnect();
    await reconnect();
    await reconnect();
    expect(reloads()).toBe(1);
    await advance(15_000);
    await reconnect();
    expect(reloads()).toBe(2);
  });
});

// On a weak link a connection can look open while nothing comes through: two
// bot replies were 20 and 25 s late on an iPhone (2027-01-01).
describe('a connection that has gone quiet after a send', () => {
  const connected = async () => {
    await mount();
    await driveOpenLast();
    await driveMessageLast({type: 'authenticated'});
    last().send.mockClear();
  };
  const pings = (ws: FakeWS) =>
    ws.send.mock.calls.filter(([frame]) => JSON.parse(frame as string).type === 'ping').length;
  const reloads = () =>
    mockInvalidate.mock.calls.filter(([arg]) => arg.queryKey[0] === 'messages').length;
  const check = () => act(async () => ctx!.checkConnection());

  it('asks the server for a sign of life, once for a burst of sends', async () => {
    await connected();
    await check();
    await check();
    expect(pings(last())).toBe(0);
    await advance(1600);
    expect(pings(last())).toBe(1);
  });

  // The server allows 30 frames a minute, and a bot answers within a second.
  it('does not ask when something has come in by itself', async () => {
    await connected();
    await check();
    await advance(900);
    await driveMessageLast({type: 'newMessage', message: {id: 'm1'}});
    await advance(10_000);
    expect(pings(last())).toBe(0);
    expect(FakeWS.instances).toHaveLength(1);
  });

  it('keeps a connection that answers, with any frame', async () => {
    await connected();
    await check();
    await advance(2000);
    await driveMessageLast({type: 'messagesRead', readerId: 'u2'});
    await advance(10_000);
    expect(FakeWS.instances).toHaveLength(1);
    expect(ctx?.isConnected).toBe(true);
    expect(mockInvalidate).not.toHaveBeenCalled();

    await check();
    await advance(1600);
    expect(pings(last())).toBe(2);
  });

  it('replaces one that says nothing for 5 s, and loads the chat at once', async () => {
    await connected();
    const quiet = last();
    await check();
    await advance(4900);
    expect(FakeWS.instances).toHaveLength(1);
    await advance(200);
    await flush();
    expect(quiet.close).toHaveBeenCalled();
    expect(FakeWS.instances).toHaveLength(2);
    expect(ctx?.connectionStatus).toBe('reconnecting');
    expect(reloads()).toBe(1);

    // What was sent between that reload and the new connection is loaded too.
    await driveOpenLast();
    await driveMessageLast({type: 'authenticated'});
    expect(ctx?.isConnected).toBe(true);
    expect(reloads()).toBe(2);
  });

  it('pays no more attention to the connection it gave up', async () => {
    await connected();
    const quiet = last();
    await check();
    await advance(5100);
    await flush();
    await driveOpenLast();
    await driveMessageLast({type: 'authenticated'});
    const seen: unknown[] = [];
    ctx!.onMessage(message => seen.push(message));
    await act(async () => {
      quiet.driveMessage({type: 'newMessage', message: {id: 'm1'}});
      quiet.driveClose(1000, 'Replaced by a newer connection');
    });
    expect(seen).toEqual([]);
    expect(ctx?.isConnected).toBe(true);
    await advance(3000);
    expect(FakeWS.instances).toHaveLength(2);
  });

  it('does not judge by time the phone spent asleep', async () => {
    await connected();
    await check();
    // The timer fires long after it was due: the app was paused meanwhile.
    jest.setSystemTime(Date.now() + 60_000);
    await advance(5100);
    await flush();
    expect(FakeWS.instances).toHaveLength(1);
    await advance(5100);
    await flush();
    expect(FakeWS.instances).toHaveLength(2);
  });

  it('does nothing without a connection the server has let in', async () => {
    await mount();
    await driveOpenLast();
    await check();
    await advance(1600);
    expect(pings(last())).toBe(0);
    await driveMessageLast({type: 'authenticated'});
    await driveCloseLast();
    const closed = last();
    await check();
    await advance(1600);
    expect(pings(closed)).toBe(0);
  });

  it('is not left waiting on a dead one by three unanswered heartbeats', async () => {
    await connected();
    await advance(90_000);
    await flush();
    expect(FakeWS.instances).toHaveLength(2);
  });
});

// After airplane mode a phone was online again in 3 s, but the app waited up to
// 17 s for its next try, and after a long outage a minute (2027-01-01).
describe('how soon it tries again', () => {
  const failTimes = async (count: number) => {
    for (let i = 0; i < count; i++) {
      await driveCloseLast();
      await advance(70_000);
    }
  };
  const appStateChange = async (state: string) => {
    mockAppStateCurrent = state;
    await act(async () => {
      mockAppStateListener?.(state);
    });
  };

  it('never waits more than 5 s while the app is on screen', async () => {
    await mount();
    await failTimes(10);
    const delays = reconnectDelays();
    expect(delays).toHaveLength(10);
    expect(Math.max(...delays)).toBeLessThanOrEqual(5000);
    expect(Math.max(...delays)).toBeGreaterThan(3500);
  });

  it('still backs off to about a minute while it is not', async () => {
    await mount();
    await appStateChange('background');
    await failTimes(10);
    expect(reconnectDelays().slice(-1)[0]).toBeGreaterThan(50_000);
  });

  it('gives up an attempt that gets no answer in 15 s, and tries again', async () => {
    await mount();
    const stuck = last();
    await advance(14_900);
    expect(stuck.close).not.toHaveBeenCalled();
    await advance(200);
    expect(stuck.close).toHaveBeenCalled();
    expect(ctx?.connectionStatus).toBe('reconnecting');
    await advance(2000);
    expect(FakeWS.instances).toHaveLength(2);

    // What the stuck one does later changes nothing.
    await driveOpenLast();
    await driveMessageLast({type: 'authenticated'});
    await act(async () => stuck.driveClose(1006));
    expect(ctx?.isConnected).toBe(true);
    await advance(20_000);
    expect(FakeWS.instances).toHaveLength(2);
  });

  it('counts a connection that opened but was never let in as no answer', async () => {
    await mount();
    await driveOpenLast();
    await advance(15_100);
    await advance(2000);
    expect(FakeWS.instances).toHaveLength(2);
  });

  it('keeps that limit when the app comes back to the screen meanwhile', async () => {
    await mount();
    await driveCloseLast();
    await advance(2000);
    const stuck = last();
    await appStateChange('background');
    await appStateChange('active');
    expect(FakeWS.instances).toHaveLength(2);
    await advance(15_000);
    expect(stuck.close).toHaveBeenCalled();
  });
});
