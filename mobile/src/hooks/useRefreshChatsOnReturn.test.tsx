import React from 'react';
import renderer, {act} from 'react-test-renderer';

let mockAppStateListener: ((s: string) => void) | null = null;
let mockAppStateCurrent = 'active';
const mockRemove = jest.fn();
jest.mock('react-native', () => ({
  AppState: {
    get currentState() {
      return mockAppStateCurrent;
    },
    addEventListener: (_type: string, handler: (s: string) => void) => {
      mockAppStateListener = handler;
      return {remove: mockRemove};
    },
  },
}));

const mockInvalidate = jest.fn();
jest.mock('@services/queryClient', () => ({
  queryClient: {invalidateQueries: (...args: unknown[]) => mockInvalidate(...args)},
}));

import {useRefreshChatsOnReturn} from './useRefreshChatsOnReturn';

function Probe() {
  useRefreshChatsOnReturn();
  return null;
}

let tree: renderer.ReactTestRenderer | null = null;
const mount = () => {
  act(() => {
    tree = renderer.create(<Probe />);
  });
};
const appState = (state: string) => {
  mockAppStateCurrent = state;
  act(() => {
    mockAppStateListener?.(state);
  });
};

beforeEach(() => {
  mockAppStateListener = null;
  mockAppStateCurrent = 'active';
  mockRemove.mockClear();
  mockInvalidate.mockClear();
});

afterEach(() => {
  act(() => {
    tree?.unmount();
  });
  tree = null;
});

// While the app is off screen the phone pauses it, so a message that arrives
// then never reaches the open chat or the conversation list. Found on a Pixel
// (2026-12-25): the notification showed, but the chat it led to did not have
// the message in it.
describe('useRefreshChatsOnReturn', () => {
  it('reloads the chats when the app comes back on screen', () => {
    mount();
    appState('background');
    expect(mockInvalidate).not.toHaveBeenCalled();

    appState('active');
    expect(mockInvalidate).toHaveBeenCalledTimes(5);
    expect(mockInvalidate).toHaveBeenCalledWith({queryKey: ['messages']});
    expect(mockInvalidate).toHaveBeenCalledWith({queryKey: ['conversations']});
    expect(mockInvalidate).toHaveBeenCalledWith({queryKey: ['unread-count']});
    expect(mockInvalidate).toHaveBeenCalledWith({queryKey: ['friends']});
    expect(mockInvalidate).toHaveBeenCalledWith({queryKey: ['friend-requests']});
  });

  it('also reloads after the in-between "inactive" state', () => {
    mount();
    appState('inactive');
    appState('active');
    expect(mockInvalidate).toHaveBeenCalledTimes(5);
  });

  it('does nothing while the app simply stays on screen', () => {
    mount();
    appState('active');
    expect(mockInvalidate).not.toHaveBeenCalled();
  });

  it('reloads on the first "active" when the app was started off screen', () => {
    mockAppStateCurrent = 'background';
    mount();
    appState('active');
    expect(mockInvalidate).toHaveBeenCalledTimes(5);
  });

  it('stops listening when it is unmounted', () => {
    mount();
    act(() => {
      tree?.unmount();
    });
    tree = null;
    expect(mockRemove).toHaveBeenCalledTimes(1);
  });
});
