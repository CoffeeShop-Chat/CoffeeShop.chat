import React from 'react';
import {Button,TextInput} from 'react-native';
import {notifySafetyReview,notifyAccountBan} from '@services/safetyReview';
import renderer, {act} from 'react-test-renderer';

const mockGetItem = jest.fn();
const mockSetItem = jest.fn();
const mockRemoveItem = jest.fn();
const mockGet = jest.fn();
const mockClearSession = jest.fn();
const mockPost = jest.fn();

jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: {
    getItem: (...args: unknown[]) => mockGetItem(...args),
    setItem: (...args: unknown[]) => mockSetItem(...args),
    removeItem: (...args: unknown[]) => mockRemoveItem(...args),
  },
}));
jest.mock('@services/apiClient', () => ({
  __esModule: true,
  default: {
    get: (...args: unknown[]) => mockGet(...args),
    clearSession: (...args: unknown[]) => mockClearSession(...args),
    post: (...args: unknown[]) => mockPost(...args),
    refreshCsrfToken: jest.fn(),
    getCsrfToken: jest.fn(),
    storeCsrfToken: jest.fn(),
  },
}));
jest.mock('@services/queryClient', () => ({
  queryClient: {clear: jest.fn()},
}));
let mockServer = 'https://coffeeshop.chat';
jest.mock('@services/serverStore', () => ({
  getActiveServer: () => mockServer,
}));

import {UserProvider, useUser} from './UserContext';

const returningUser = {
  id: 'returning-user',
  username: 'returning_user',
  interests: [],
};

let latestContext: ReturnType<typeof useUser> | undefined;

function Probe() {
  latestContext = useUser();
  return null;
}

beforeEach(() => {
  latestContext = undefined;
  mockGetItem.mockReset().mockResolvedValue(null);
  mockSetItem.mockReset().mockResolvedValue(undefined);
  mockRemoveItem.mockReset().mockResolvedValue(undefined);
  mockGet.mockReset().mockResolvedValue(returningUser);
  mockClearSession.mockReset().mockResolvedValue(undefined);
  mockServer = 'https://coffeeshop.chat';
});

describe('mobile UserProvider session restoration', () => {
  it('shows a server-scoped ban and submits a single text appeal', async () => {
    let tree!: renderer.ReactTestRenderer;
    await act(async()=>{tree=renderer.create(<UserProvider><Probe /></UserProvider>);});
    await act(async()=>notifyAccountBan('https://old.example.org'));
    expect(tree.root.findAllByType(Probe)).toHaveLength(1);
    mockGet.mockResolvedValueOnce({ban:{version:'v1',policy:'standard',status:'available',message:'Appeal available'}});
    mockPost.mockReset().mockResolvedValueOnce({status:'pending',message:'Pending'});
    await act(async()=>notifyAccountBan(mockServer));
    expect(tree.root.findAllByType(Probe)).toHaveLength(0);
    const submit=()=>tree.root.findAllByType(Button).find(b=>b.props.title==='Submit appeal');
    expect(submit()!.props.disabled).toBe(true);
    await act(async()=>tree.root.findByType(TextInput).props.onChangeText('The account was misidentified.'));
    await act(async()=>submit()!.props.onPress());
    expect(mockPost).toHaveBeenCalledWith('/api/ban-appeal',{version:'v1',statement:'The account was misidentified.'});
    expect(submit()).toBeUndefined();
    await act(async()=>tree.unmount());
  });

  it('shows a hold only for the active server and rechecks without losing the session', async () => {
    let tree!: renderer.ReactTestRenderer;
    await act(async () => {
      tree = renderer.create(<UserProvider><Probe /></UserProvider>);
    });
    await act(async () => notifySafetyReview('https://old.example.org', 'Review pending'));
    expect(tree.root.findAllByType(Probe)).toHaveLength(1);
    await act(async () => notifySafetyReview(mockServer, 'Review pending'));
    expect(tree.root.findAllByType(Probe)).toHaveLength(0);
    const check = tree.root.findAllByType(Button).find(button => button.props.title === 'Check status');
    await act(async () => check!.props.onPress());
    expect(tree.root.findAllByType(Probe)).toHaveLength(1);
    expect(mockClearSession).not.toHaveBeenCalled();
    await act(async () => tree.unmount());
  });

  it('creates a hosted age link only after the account holder chooses to continue', async () => {
    let tree!: renderer.ReactTestRenderer;
    await act(async () => {
      tree = renderer.create(<UserProvider><Probe /></UserProvider>);
    });
    mockGet.mockResolvedValueOnce({check:{canStart:true,message:'Review requested'}});
    mockPost.mockReset().mockResolvedValueOnce({check:{canRefresh:true,message:'Pending'},url:'https://test.veriff.me/check'});
    await act(async () => notifySafetyReview(mockServer, 'Review pending'));
    const button = (title:string) => tree.root.findAllByType(Button).find(b => b.props.title === title);
    expect(mockPost).not.toHaveBeenCalled();
    await act(async () => button('Create my Veriff link')!.props.onPress());
    expect(mockPost).toHaveBeenCalledWith('/api/age-verification/start',{continueToProvider:true});
    expect(button('Open Veriff')).toBeDefined();
    expect(button('Check result')).toBeDefined();
    await act(async () => tree.unmount());
  });

  it('restores a cookie session when AsyncStorage has no cached user', async () => {
    let tree: renderer.ReactTestRenderer;

    await act(async () => {
      tree = renderer.create(
        <UserProvider>
          <Probe />
        </UserProvider>,
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(mockGetItem).toHaveBeenCalledWith('user:coffeeshop.chat');
    expect(mockGet).toHaveBeenCalledWith(
      '/api/users/me',
      undefined,
      expect.any(Object),
    );
    expect(latestContext?.user).toEqual(returningUser);
    expect(latestContext?.authReady).toBe(true);
    expect(mockSetItem).toHaveBeenCalledWith('user:coffeeshop.chat', JSON.stringify(returningUser));

    await act(async () => tree!.unmount());
  });

  it("reads and writes the cached user under the active server's own key", async () => {
    mockServer = 'https://chat.example.org';
    let tree: renderer.ReactTestRenderer;

    await act(async () => {
      tree = renderer.create(
        <UserProvider>
          <Probe />
        </UserProvider>,
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(mockGetItem).toHaveBeenCalledWith('user:chat.example.org');
    expect(mockSetItem).toHaveBeenCalledWith('user:chat.example.org', JSON.stringify(returningUser));
    const touched = [...mockGetItem.mock.calls, ...mockSetItem.mock.calls, ...mockRemoveItem.mock.calls].map(c => c[0]);
    expect(touched).not.toContain('user');
    expect(touched).not.toContain('user:coffeeshop.chat');

    await act(async () => tree!.unmount());
  });

  it("signing out removes only the active server's cached user", async () => {
    mockServer = 'https://chat.example.org';
    let tree: renderer.ReactTestRenderer;

    await act(async () => {
      tree = renderer.create(
        <UserProvider>
          <Probe />
        </UserProvider>,
      );
      await Promise.resolve();
      await Promise.resolve();
    });
    mockRemoveItem.mockClear();

    await act(async () => {
      await latestContext!.logout();
    });

    expect(latestContext?.user).toBeNull();
    expect(mockClearSession).toHaveBeenCalledTimes(1);
    expect(mockRemoveItem.mock.calls.map(c => c[0])).toEqual(
      expect.arrayContaining(['user:chat.example.org']),
    );
    expect(mockRemoveItem.mock.calls.map(c => c[0])).not.toContain('user:coffeeshop.chat');

    await act(async () => tree!.unmount());
  });
});

// The session check gives up after 5 seconds so a dead connection cannot hold the
// app on its splash screen. But a timer that is merely OVERDUE must not beat an
// answer that has already arrived. That happens when Android's notification
// prompt puts the app in the background just after the check sends its request:
// nothing reaches JavaScript until the prompt is answered, and then the response
// and the long-overdue timer are delivered together (found on the emulator,
// 2026-12-09).
describe('mobile UserProvider session check timing', () => {
  const flush = async () => {
    for (let i = 0; i < 10; i++) {
      await Promise.resolve();
    }
  };
  const mount = async () => {
    let tree!: renderer.ReactTestRenderer;
    await act(async () => {
      tree = renderer.create(
        <UserProvider>
          <Probe />
        </UserProvider>,
      );
      await flush();
    });
    return tree;
  };
  const advance = async (ms: number) => {
    await act(async () => {
      jest.advanceTimersByTime(ms);
      await flush();
    });
  };
  let errorSpy: jest.SpyInstance;

  beforeEach(() => {
    jest.useFakeTimers();
    errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    errorSpy.mockRestore();
    jest.useRealTimers();
  });

  it('uses an answer that is already arriving when the overdue timer fires', async () => {
    // The request has left and its answer lands 30 ms after the timer: on the
    // device, the response body was still being read when the timer ran.
    mockGet.mockImplementation(
      () => new Promise(resolve => setTimeout(() => resolve(returningUser), 5_030)),
    );
    const tree = await mount();

    await advance(5_030);

    expect(latestContext?.user).toEqual(returningUser);
    expect(latestContext?.authReady).toBe(true);
    expect(errorSpy).not.toHaveBeenCalledWith('Failed to validate session:', expect.anything());
    await act(async () => tree.unmount());
  });

  it('cancels a request that has not answered in time, and reports a timeout', async () => {
    let cancelled = false;
    mockGet.mockImplementation(
      (_endpoint: string, _headers: unknown, signal: AbortSignal) =>
        new Promise((_, reject) => {
          signal.addEventListener('abort', () => {
            cancelled = true;
            const error = new Error('Aborted');
            error.name = 'AbortError';
            reject(error);
          });
        }),
    );
    const tree = await mount();
    expect(latestContext?.authReady).toBe(false);

    await advance(5_000);

    expect(cancelled).toBe(true);
    expect(latestContext?.authReady).toBe(true);
    expect(latestContext?.user).toBeNull();
    expect(errorSpy).toHaveBeenCalledWith(
      'Failed to validate session:',
      expect.objectContaining({message: 'Session check timed out'}),
    );
    await act(async () => tree.unmount());
  });

  it('still finishes when the request never settles at all, even after being cancelled', async () => {
    mockGet.mockImplementation(() => new Promise(() => {}));
    const tree = await mount();

    await advance(5_000 + 2_000);

    expect(latestContext?.authReady).toBe(true);
    expect(errorSpy).toHaveBeenCalledWith(
      'Failed to validate session:',
      expect.objectContaining({message: 'Session check timed out'}),
    );
    await act(async () => tree.unmount());
  });

  it('keeps the cached user when the check times out', async () => {
    mockGetItem.mockResolvedValue(JSON.stringify(returningUser));
    mockGet.mockImplementation(() => new Promise(() => {}));
    const tree = await mount();

    await advance(5_000 + 2_000);

    expect(latestContext?.user).toEqual(returningUser);
    expect(mockRemoveItem).not.toHaveBeenCalled();
    expect(mockClearSession).not.toHaveBeenCalled();
    await act(async () => tree.unmount());
  });
});
