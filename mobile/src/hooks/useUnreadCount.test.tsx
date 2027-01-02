import React from 'react';
import renderer, {act} from 'react-test-renderer';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';

const mockGet = jest.fn();
jest.mock('@services/apiClient', () => ({
  __esModule: true,
  default: {get: (...args: unknown[]) => mockGet(...args)},
}));

let mockUser: {id: string} | null = {id: 'me'};
jest.mock('@contexts/UserContext', () => ({
  useUser: () => ({user: mockUser}),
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

import {CHAT_LISTS_DELAY_MS} from '@services/chatLists';
import {chatsTabBadge, useUnreadCount} from './useUnreadCount';

let seen: number[] = [];
function Probe() {
  seen.push(useUnreadCount());
  return null;
}

let tree: renderer.ReactTestRenderer | null = null;
let client: QueryClient;

const flush = async () => {
  await act(async () => {
    await new Promise<void>(resolve => setTimeout(() => resolve(), 0));
  });
};
const mount = async () => {
  client = new QueryClient({defaultOptions: {queries: {retry: false, gcTime: 0}}});
  await act(async () => {
    tree = renderer.create(
      <QueryClientProvider client={client}>
        <Probe />
      </QueryClientProvider>,
    );
  });
  await flush();
};
const last = () => seen[seen.length - 1];

beforeEach(() => {
  seen = [];
  mockUser = {id: 'me'};
  mockGet.mockReset();
  mockWs.handlers.clear();
});

afterEach(async () => {
  await act(async () => {
    tree?.unmount();
    client?.clear();
  });
  tree = null;
});

// The Chats tab had its unread dot drawn in the design and in the tab bar, but
// nothing fed it, so a new message showed nowhere outside the Chats list.
describe('useUnreadCount', () => {
  it('reports how many messages are unread', async () => {
    mockGet.mockResolvedValue({count: 3});
    await mount();
    expect(mockGet).toHaveBeenCalledWith('/api/messages/unread/count');
    expect(last()).toBe(3);
  });

  it('asks again when a message arrives', async () => {
    mockGet.mockResolvedValueOnce({count: 0}).mockResolvedValue({count: 1});
    await mount();
    expect(last()).toBe(0);

    await act(async () => {
      mockWs.handlers.forEach(handler => handler({id: 'm1'}));
      // Refreshes wait a moment, so that a burst of messages costs one.
      await new Promise<void>(resolve => setTimeout(() => resolve(), CHAT_LISTS_DELAY_MS + 50));
    });
    await flush();
    expect(last()).toBe(1);
  });

  it('is zero, and asks nothing, when nobody is signed in', async () => {
    mockUser = null;
    await mount();
    expect(mockGet).not.toHaveBeenCalled();
    expect(last()).toBe(0);
  });

  it('is zero when the count cannot be loaded', async () => {
    mockGet.mockRejectedValue(new Error('offline'));
    await mount();
    expect(last()).toBe(0);
  });
});

describe('chatsTabBadge', () => {
  it('shows the dot only when something is unread', () => {
    expect(chatsTabBadge(0)).toBeUndefined();
    expect(chatsTabBadge(1)).toBe(1);
    expect(chatsTabBadge(12)).toBe(12);
  });
});
