const mockStore = new Map<string, string>();
jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: {
    getItem: jest.fn((k: string) => Promise.resolve(mockStore.has(k) ? mockStore.get(k)! : null)),
    setItem: jest.fn((k: string, v: string) => {
      mockStore.set(k, v);
      return Promise.resolve();
    }),
    removeItem: jest.fn((k: string) => {
      mockStore.delete(k);
      return Promise.resolve();
    }),
  },
}));

import {Platform} from 'react-native';
import {
  DEFAULT_SERVER,
  getActiveServer,
  isDefaultServer,
  loadServerStore,
  setActiveServer,
  knownServers,
  fetchServerInfo,
  getActiveServerInfo,
  loadActiveServerInfo,
} from './serverStore';

const OTHER = 'https://chat.example.org';
const THIRD = 'https://third.example.org';

const info = (over: Record<string, unknown> = {}) => ({
  software: 'coffeeshop' as const,
  apiVersion: 1,
  name: 'Riverside Café',
  operator: {name: 'Riverside Café Ltd', contact: 'hello@example.org'},
  join: {rule: 'open' as const, venueName: null, radiusMeters: null},
  features: {pushProjectId: null, beanEarning: false, voiceNotes: false},
  links: {terms: '/TOS.md', privacy: '/PRIVACY.md', childSafety: '/CHILD-SAFETY.md', source: null},
  ...over,
});

const fetchMock = jest.fn();
const respond = (
  status: number,
  body: unknown,
  from: {url?: string; headers?: Record<string, string>} = {},
) => ({
  ok: status >= 200 && status < 300,
  status,
  url: from.url,
  headers: {get: (name: string) => from.headers?.[name.toLowerCase()] ?? null},
  json: async () => body,
});

beforeEach(async () => {
  mockStore.clear();
  fetchMock.mockReset();
  (globalThis as any).fetch = fetchMock;
  await loadServerStore(); // back to the default server, nothing known about it
});

describe('the active server', () => {
  it('is the default until one is chosen — and the committed default is the official server', () => {
    // Also pins config/devServer.ts: USE_PRODUCTION_SERVER must be committed as true.
    expect(DEFAULT_SERVER).toBe('https://coffeeshop.chat');
    expect(getActiveServer()).toBe(DEFAULT_SERVER);
    expect(isDefaultServer()).toBe(true);
  });

  it('a chosen server is active at once and survives a restart', async () => {
    await setActiveServer(OTHER, info());
    expect(getActiveServer()).toBe(OTHER);
    expect(isDefaultServer()).toBe(false);
    expect(mockStore.get('@active_server')).toBe(OTHER);

    await loadServerStore(); // what start-up does
    expect(getActiveServer()).toBe(OTHER);
  });

  it('choosing the default removes the saved choice rather than storing it', async () => {
    await setActiveServer(OTHER, info());
    await setActiveServer(DEFAULT_SERVER);
    expect(getActiveServer()).toBe(DEFAULT_SERVER);
    expect(mockStore.has('@active_server')).toBe(false);
  });

  it('a saved address that makes no sense falls back to the default', async () => {
    mockStore.set('@active_server', 'not a server');
    await loadServerStore();
    expect(getActiveServer()).toBe(DEFAULT_SERVER);
  });
});

describe('knownServers', () => {
  it('always starts with the default server', async () => {
    expect(await knownServers()).toEqual([{url: DEFAULT_SERVER, name: 'coffeeshop.chat'}]);
  });

  it('lists used servers most recent first, with their last known name', async () => {
    await setActiveServer(OTHER, info());
    await setActiveServer(THIRD, info({name: 'Third Place'}));
    expect(await knownServers()).toEqual([
      {url: DEFAULT_SERVER, name: 'coffeeshop.chat'},
      {url: THIRD, name: 'Third Place'},
      {url: OTHER, name: 'Riverside Café'},
    ]);
  });

  it('keeps the name when a server is chosen again without fresh info, and lists it once', async () => {
    await setActiveServer(OTHER, info());
    await setActiveServer(DEFAULT_SERVER);
    await setActiveServer(OTHER);
    expect(await knownServers()).toEqual([
      {url: DEFAULT_SERVER, name: 'coffeeshop.chat'},
      {url: OTHER, name: 'Riverside Café'},
    ]);
  });

  it('survives a damaged list', async () => {
    mockStore.set('@known_servers', '{not json');
    expect(await knownServers()).toEqual([{url: DEFAULT_SERVER, name: 'coffeeshop.chat'}]);
    mockStore.set('@known_servers', JSON.stringify([{url: OTHER}, 'x', null, {url: THIRD, name: 'Third Place'}]));
    expect(await knownServers()).toEqual([
      {url: DEFAULT_SERVER, name: 'coffeeshop.chat'},
      {url: THIRD, name: 'Third Place'},
    ]);
  });
});

describe('fetchServerInfo', () => {
  it('ok: asks <server>/api/server-info without credentials and returns the checked answer', async () => {
    fetchMock.mockResolvedValue(respond(200, info()));
    expect(await fetchServerInfo(OTHER)).toEqual({outcome: 'ok', url: OTHER, info: info()});
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe('https://chat.example.org/api/server-info');
    expect(fetchMock.mock.calls[0][1].credentials).toBe('omit');
  });

  it('not_a_server: a 404, another kind of website, or an answer that is not JSON', async () => {
    fetchMock.mockResolvedValue(respond(404, {message: 'Not found'}));
    expect(await fetchServerInfo(OTHER)).toEqual({outcome: 'not_a_server'});
    fetchMock.mockResolvedValue(respond(200, {software: 'something-else'}));
    expect(await fetchServerInfo(OTHER)).toEqual({outcome: 'not_a_server'});
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => {
        throw new SyntaxError('Unexpected token <');
      },
    });
    expect(await fetchServerInfo(OTHER)).toEqual({outcome: 'not_a_server'});
  });

  it('too_new: the server speaks a newer interface than this app', async () => {
    fetchMock.mockResolvedValue(respond(200, info({apiVersion: 2})));
    expect(await fetchServerInfo(OTHER)).toEqual({outcome: 'too_new'});
  });

  it('unreachable: no connection, or the server is failing', async () => {
    fetchMock.mockRejectedValue(new TypeError('Network request failed'));
    expect(await fetchServerInfo(OTHER)).toEqual({outcome: 'unreachable'});
    fetchMock.mockResolvedValue(respond(503, {}));
    expect(await fetchServerInfo(OTHER)).toEqual({outcome: 'unreachable'});
  });

  it('unreachable: gives up after ten seconds', async () => {
    jest.useFakeTimers();
    try {
      fetchMock.mockImplementation(
        (_url: string, init: {signal: AbortSignal}) =>
          new Promise((_resolve, reject) => {
            init.signal.addEventListener('abort', () =>
              reject(Object.assign(new Error('Aborted'), {name: 'AbortError'})),
            );
          }),
      );
      const pending = fetchServerInfo(OTHER);
      jest.advanceTimersByTime(9_999);
      expect(fetchMock.mock.calls[0][1].signal.aborted).toBe(false);
      jest.advanceTimersByTime(1);
      await expect(pending).resolves.toEqual({outcome: 'unreachable'});
    } finally {
      jest.useRealTimers();
    }
  });
});

// A redirect turns a POST into a GET, so an address that only redirects passes
// the check (a GET) and then fails at sign-up. The app must go on with the
// address that answered (found 2027-01-02 with www.coffeeshop.chat).
describe('fetchServerInfo — an address that redirects', () => {
  const WWW = 'https://www.coffeeshop.chat';
  const answeredAt = (url: string) => fetchMock.mockResolvedValue(respond(200, info(), {url}));

  it('returns the address that answered, not the one that was asked', async () => {
    answeredAt('https://coffeeshop.chat/api/server-info');
    expect(await fetchServerInfo(WWW)).toEqual({outcome: 'ok', url: DEFAULT_SERVER, info: info()});
  });

  it('keeps the address, port included, when nothing redirects', async () => {
    answeredAt('https://chat.example.org:8443/api/server-info');
    expect(await fetchServerInfo(`${OTHER}:8443`)).toMatchObject({outcome: 'ok', url: `${OTHER}:8443`});
  });

  it('keeps the address when the platform does not say who answered', async () => {
    answeredAt('');
    expect(await fetchServerInfo(OTHER)).toMatchObject({outcome: 'ok', url: OTHER});
  });

  it('not_a_server: the redirect ends somewhere that cannot be a server address', async () => {
    answeredAt('https://chat.example.org/some/folder/api/server-info');
    expect(await fetchServerInfo(OTHER)).toEqual({outcome: 'not_a_server'});
    answeredAt('https://chat.example.org/somewhere-else');
    expect(await fetchServerInfo(OTHER)).toEqual({outcome: 'not_a_server'});
  });

  it('loading the active server\'s info never changes which server is active', async () => {
    await setActiveServer(OTHER);
    answeredAt('https://third.example.org/api/server-info');
    expect(await loadActiveServerInfo()).toEqual(info());
    expect(getActiveServer()).toBe(OTHER);
  });

  // React Native on Android reports the address that was asked for, redirect or
  // not. ServerInfoAddressInterceptor.kt puts the real one in a header.
  describe('on Android', () => {
    const os = Platform.OS;
    beforeEach(() => {
      Platform.OS = 'android';
    });
    afterEach(() => {
      Platform.OS = os;
    });

    it('reads the address from the app\'s own header', async () => {
      fetchMock.mockResolvedValue(
        respond(200, info(), {
          url: `${WWW}/api/server-info`,
          headers: {'x-app-final-url': 'https://coffeeshop.chat/api/server-info'},
        }),
      );
      expect(await fetchServerInfo(WWW)).toMatchObject({outcome: 'ok', url: DEFAULT_SERVER});
    });

    // What a missing or broken interceptor looks like from here: no error, only
    // the typed address back. Nothing in Jest can notice that; a phone must.
    it('without the header the typed address is all there is', async () => {
      fetchMock.mockResolvedValue(respond(200, info(), {url: `${WWW}/api/server-info`}));
      expect(await fetchServerInfo(WWW)).toMatchObject({outcome: 'ok', url: WWW});
    });
  });

  it('not_a_server: a release build is not led from https to http', async () => {
    const dev = (globalThis as any).__DEV__;
    (globalThis as any).__DEV__ = false;
    try {
      let release!: typeof import('./serverStore');
      jest.isolateModules(() => {
        release = require('./serverStore');
      });
      answeredAt('http://chat.example.org/api/server-info');
      expect(await release.fetchServerInfo(OTHER)).toEqual({outcome: 'not_a_server'});
    } finally {
      (globalThis as any).__DEV__ = dev;
    }
  });

  it('elsewhere the header is only something a server sent, and is ignored', async () => {
    fetchMock.mockResolvedValue(
      respond(200, info(), {
        url: `${OTHER}/api/server-info`,
        headers: {'x-app-final-url': `${THIRD}/api/server-info`},
      }),
    );
    expect(await fetchServerInfo(OTHER)).toMatchObject({outcome: 'ok', url: OTHER});
  });
});

describe('what is known about the active server', () => {
  it('is nothing until loaded; then one fetch is shared', async () => {
    fetchMock.mockResolvedValue(respond(200, info()));
    expect(getActiveServerInfo()).toBeNull();
    const [a, b] = await Promise.all([loadActiveServerInfo(), loadActiveServerInfo()]);
    expect(a).toEqual(info());
    expect(b).toEqual(info());
    expect(getActiveServerInfo()).toEqual(info());
    await loadActiveServerInfo();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe(`${DEFAULT_SERVER}/api/server-info`);
  });

  it('a failed load is not kept: the next call tries again', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Network request failed'));
    expect(await loadActiveServerInfo()).toBeNull();
    expect(getActiveServerInfo()).toBeNull();
    fetchMock.mockResolvedValue(respond(200, info()));
    expect(await loadActiveServerInfo()).toEqual(info());
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('info handed over when choosing a server needs no request', async () => {
    await setActiveServer(OTHER, info());
    expect(getActiveServerInfo()).toEqual(info());
    expect(await loadActiveServerInfo()).toEqual(info());
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('never answers for a different server than the active one', async () => {
    await setActiveServer(OTHER, info());
    await setActiveServer(THIRD);
    expect(getActiveServerInfo()).toBeNull();
    fetchMock.mockResolvedValue(respond(200, info({name: 'Third Place'})));
    expect((await loadActiveServerInfo())?.name).toBe('Third Place');
    expect(fetchMock.mock.calls[0][0]).toBe('https://third.example.org/api/server-info');
  });

  it('an answer that arrives after a switch is not kept for the new server', async () => {
    let answer!: (value: unknown) => void;
    fetchMock.mockReturnValueOnce(new Promise(resolve => (answer = resolve)));
    const slow = loadActiveServerInfo(); // for the default server
    await setActiveServer(OTHER);
    answer(respond(200, info({name: 'The default server'})));
    await slow;
    expect(getActiveServerInfo()).toBeNull();
  });
});
