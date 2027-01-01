import React from 'react';
import renderer, {act} from 'react-test-renderer';

let mockAppStateListener: ((s: string) => void) | null = null;
jest.mock('react-native', () => ({
  AppState: {
    currentState: 'active',
    addEventListener: (_type: string, handler: (s: string) => void) => {
      mockAppStateListener = handler;
      return {
        remove: () => {
          mockAppStateListener = null;
        },
      };
    },
  },
}));
let mockFocused = true;
jest.mock('@react-navigation/native', () => ({
  useFocusEffect: (effect: () => void | (() => void)) => {
    const {useEffect} = require('react');
    const focused = mockFocused;
    useEffect(() => (focused ? effect() : undefined), [effect, focused]);
  },
}));
let mockUser: {id: string} | null = {id: 'me'};
jest.mock('@contexts/UserContext', () => ({useUser: () => ({user: mockUser})}));
let mockConnected = true;
jest.mock('@contexts/WebSocketContext', () => ({useWebSocket: () => ({isConnected: mockConnected})}));

import {useRetryAfterOffline} from './useRetryAfterOffline';

const refetch = jest.fn();
function Probe({failed}: {failed: boolean}) {
  useRetryAfterOffline({failed, refetch});
  return null;
}

let tree: renderer.ReactTestRenderer;
let failed: boolean;
const draw = () =>
  act(() => {
    if (tree) {
      tree.update(<Probe failed={failed} />);
    } else {
      tree = renderer.create(<Probe failed={failed} />);
    }
  });
const openTab = () => {
  mockFocused = true;
  draw();
};
const leaveTab = () => {
  mockFocused = false;
  draw();
};
const connection = (up: boolean) => {
  mockConnected = up;
  draw();
};
const app = (...states: string[]) => act(() => states.forEach(s => mockAppStateListener?.(s)));

beforeEach(() => {
  tree = undefined as unknown as renderer.ReactTestRenderer;
  refetch.mockClear();
  mockFocused = true;
  mockConnected = true;
  mockUser = {id: 'me'};
  failed = true;
});
afterEach(() => act(() => tree.unmount()));

describe('a query that failed is tried again', () => {
  it('when its tab is opened', () => {
    mockFocused = false;
    draw();
    expect(refetch).not.toHaveBeenCalled();
    openTab();
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it('when the app comes back on screen', () => {
    draw();
    refetch.mockClear();
    app('background');
    expect(refetch).not.toHaveBeenCalled();
    app('active');
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it('when the live connection comes back', () => {
    mockConnected = false;
    draw();
    refetch.mockClear();
    connection(true);
    expect(refetch).toHaveBeenCalledTimes(1);
    connection(false);
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it('without cutting off a try that is already under way', () => {
    draw();
    expect(refetch).toHaveBeenCalledWith({cancelRefetch: false});
  });
});

describe('nothing is sent', () => {
  it('because a query failed: only an event counts, or a server that refuses would be asked without end', () => {
    failed = false;
    draw();
    failed = true;
    draw();
    draw();
    expect(refetch).not.toHaveBeenCalled();
  });

  it('when all is well', () => {
    failed = false;
    mockConnected = false;
    draw();
    connection(true);
    app('background', 'active');
    leaveTab();
    openTab();
    expect(refetch).not.toHaveBeenCalled();
  });

  it('for a tab that is not open', () => {
    mockFocused = false;
    mockConnected = false;
    draw();
    connection(true);
    app('background', 'active');
    expect(refetch).not.toHaveBeenCalled();
  });

  it('when nobody is signed in', () => {
    mockUser = null;
    mockConnected = false;
    draw();
    connection(true);
    app('background', 'active');
    expect(refetch).not.toHaveBeenCalled();
  });
});
