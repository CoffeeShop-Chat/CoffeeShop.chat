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
function Probe(query: {failed: boolean; loading: boolean}) {
  useRetryAfterOffline({...query, refetch});
  return null;
}

let tree: renderer.ReactTestRenderer;
let failed: boolean;
let loading: boolean;
const draw = () =>
  act(() => {
    if (tree) {
      tree.update(<Probe failed={failed} loading={loading} />);
    } else {
      tree = renderer.create(<Probe failed={failed} loading={loading} />);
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
  loading = false;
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

// The connection can come back while a load sent without it is still waiting to
// fail. That event must not be lost, or the error page stays after all.
describe('an event during a load', () => {
  const startLoad = () => {
    failed = false;
    loading = true;
    draw();
  };
  const endLoad = (result: 'failed' | 'fine') => {
    failed = result === 'failed';
    loading = false;
    draw();
  };

  it.each([
    ['the connection comes back', () => { connection(false); connection(true); }],
    ['the app comes back on screen', () => app('background', 'active')],
  ])('%s: one more try if that load fails, and no more after that', (_name, event) => {
    startLoad();
    event();
    expect(refetch).not.toHaveBeenCalled();
    endLoad('failed');
    expect(refetch).toHaveBeenCalledTimes(1);
    loading = true;
    draw();
    endLoad('failed');
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it('is forgotten when the load succeeds', () => {
    startLoad();
    app('background', 'active');
    endLoad('fine');
    failed = true;
    draw();
    expect(refetch).not.toHaveBeenCalled();
  });

  it('opening the tab is no reason for a second try: it is what started the load', () => {
    mockFocused = false;
    startLoad();
    openTab();
    endLoad('failed');
    expect(refetch).not.toHaveBeenCalled();
  });

  it('sends nothing if the tab was left or the person signed out before the load failed', () => {
    startLoad();
    app('background', 'active');
    leaveTab();
    endLoad('failed');
    expect(refetch).not.toHaveBeenCalled();
    openTab();
    refetch.mockClear();
    startLoad();
    app('background', 'active');
    mockUser = null;
    endLoad('failed');
    expect(refetch).not.toHaveBeenCalled();
  });
});
