import * as Keychain from 'react-native-keychain';
const fetchMock = jest.fn();
(globalThis as any).fetch = fetchMock;

// Cookies and Keychain entries are held per URL / per service, like the real
// stores, so a test can see exactly which server's data a call touched.
const mockCookies: Record<string, Record<string, {name: string; value: string}>> = {};
jest.mock('@react-native-cookies/cookies', () => ({
  __esModule: true,
  default: {
    get: jest.fn(async (url: string) => mockCookies[url] ?? {}),
    set: jest.fn(async () => true),
    setFromResponse: jest.fn(async () => true),
    clearByName: jest.fn(async () => true),
    clearAll: jest.fn(async () => true),
  },
}));
const mockKeychain: Record<string, string> = {};
jest.mock('react-native-keychain', () => ({
  STORAGE_TYPE: {AES_GCM_NO_AUTH: 'KeystoreAESGCM_NoAuth'},
  getGenericPassword: jest.fn(async ({service}: {service: string}) =>
    service in mockKeychain ? {password: mockKeychain[service]} : false,
  ),
  setGenericPassword: jest.fn(async (_user: string, password: string, {service}: {service: string}) => {
    mockKeychain[service] = password;
    return true;
  }),
  resetGenericPassword: jest.fn(async ({service}: {service: string}) => {
    delete mockKeychain[service];
    return true;
  }),
}));
let mockServer = 'https://coffeeshop.chat';
jest.mock('./serverStore', () => ({getActiveServer: () => mockServer}));

import {Platform} from 'react-native';
import CookieManager from '@react-native-cookies/cookies';
import {onSafetyReview} from './safetyReview';
import { apiClient } from './apiClient';

const A = 'https://coffeeshop.chat';
const B = 'https://chat.example.org';
const okResponse = (body: unknown = { ok: true }, headers: Record<string, string> = {}) => ({
  ok: true,
  text: async () => JSON.stringify(body),
  json: async () => body,
  headers: { get: (name: string) => headers[name] ?? null },
});

beforeEach(() => {
  jest.clearAllMocks(); // call history only — the store-backed implementations above stay
  fetchMock.mockReset();
  fetchMock.mockResolvedValue(okResponse());
  mockServer = A;
  for (const key of Object.keys(mockCookies)) delete mockCookies[key];
  for (const key of Object.keys(mockKeychain)) delete mockKeychain[key];
  mockKeychain['csrf_token:coffeeshop.chat'] = 'csrf-test-token';
  // Reset the in-memory CSRF cache so the Keychain mock is consulted each time
  (apiClient as any).csrfTokens.clear();
});

it('announces an authenticated safety hold once and keeps credentials', async () => {
  const listener = jest.fn();
  const unsubscribe = onSafetyReview(listener);
  try {
    fetchMock.mockResolvedValue({
      ...okResponse({code:'SAFETY_REVIEW',message:'Access paused'}), ok:false, status:403,
    });
    await expect(apiClient.get('/api/users/me')).rejects.toThrow('Access paused');
    expect(listener).toHaveBeenCalledWith(A, 'Access paused');
    await expect(apiClient.post('/api/auth/login', {})).rejects.toThrow('Access paused');
    expect(listener).toHaveBeenCalledTimes(1);
    expect(mockKeychain['csrf_token:coffeeshop.chat']).toBeTruthy();
  } finally {
    unsubscribe();
  }
});

describe('apiClient extraHeaders', () => {
  it('merges extraHeaders into the request when provided', async () => {
    await apiClient.post('/api/x', { a: 1 }, { 'x-attestation-token': 'TOK', 'x-attestation-platform': 'android' });
    const init = fetchMock.mock.calls[0][1];
    expect(init.headers['x-attestation-token']).toBe('TOK');
    expect(init.headers['x-attestation-platform']).toBe('android');
  });
  it('sends no such headers when extraHeaders is omitted', async () => {
    await apiClient.post('/api/x', { a: 1 });
    const init = fetchMock.mock.calls[0][1];
    expect(init.headers['x-attestation-token']).toBeUndefined();
  });
});

describe('apiClient error logging hygiene', () => {
  let errorSpy: jest.SpyInstance;
  beforeEach(() => {
    errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    errorSpy.mockRestore();
  });

  it('does not console.error on a 401 (expected: session expiry is handled silently upstream)', async () => {
    fetchMock.mockResolvedValueOnce({
      ok: false,
      status: 401,
      text: async () => JSON.stringify({ message: 'unauthorized' }),
      headers: { get: () => null },
    });
    await expect(apiClient.get('/api/users/me')).rejects.toThrow('Session expired');
    expect(errorSpy).not.toHaveBeenCalledWith('API request failed:', expect.anything());
  });

  it('does not console.error on AbortError (expected: timeouts/unmounts abort in-flight requests)', async () => {
    const abortErr = Object.assign(new Error('Aborted'), { name: 'AbortError' });
    fetchMock.mockRejectedValueOnce(abortErr);
    await expect(apiClient.get('/api/users/me')).rejects.toThrow('Aborted');
    expect(errorSpy).not.toHaveBeenCalledWith('API request failed:', expect.anything());
  });

  it('still console.errors unexpected failures', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Network request failed'));
    await expect(apiClient.get('/api/users/me')).rejects.toThrow('Network request failed');
    expect(errorSpy).toHaveBeenCalledWith('API request failed:', expect.anything());
  });
});

describe('apiClient talks to the active server', () => {
  it('builds every URL from the server store, at the time of the request', async () => {
    await apiClient.get('/api/users/me');
    expect(fetchMock.mock.calls[0][0]).toBe('https://coffeeshop.chat/api/users/me');
    mockServer = B;
    await apiClient.get('/api/users/me');
    expect(fetchMock.mock.calls[1][0]).toBe('https://chat.example.org/api/users/me');
  });
});

describe('sign-in data is kept per server', () => {
  it("a request never carries another server's cookie", async () => {
    const android = jest.replaceProperty(Platform, 'OS', 'android');
    try {
      mockCookies[A] = { sessionToken: { name: 'sessionToken', value: 'SESSION-ON-A' } };
      mockCookies[B] = { sessionToken: { name: 'sessionToken', value: 'SESSION-ON-B' } };

      await apiClient.get('/api/users/me');
      expect(fetchMock.mock.calls[0][1].headers.Cookie).toBe('sessionToken=SESSION-ON-A');

      mockServer = B;
      await apiClient.get('/api/users/me');
      expect(fetchMock.mock.calls[1][0]).toBe('https://chat.example.org/api/users/me');
      expect(fetchMock.mock.calls[1][1].headers.Cookie).toBe('sessionToken=SESSION-ON-B');
      expect(JSON.stringify(fetchMock.mock.calls[1])).not.toContain('SESSION-ON-A');
      expect((CookieManager.get as jest.Mock).mock.calls.map(c => c[0])).toEqual([A, B]);
    } finally {
      android.restore();
    }
  });

  it('each server has its own CSRF token, fetched from that server', async () => {
    mockServer = B; // no token stored for B yet
    fetchMock
      .mockResolvedValueOnce(okResponse({ csrfToken: 'csrf-from-B' })) // GET <B>/api/csrf-token
      .mockResolvedValueOnce(okResponse());
    await apiClient.post('/api/x', { a: 1 });
    expect(fetchMock.mock.calls[0][0]).toBe('https://chat.example.org/api/csrf-token');
    expect(fetchMock.mock.calls[1][1].headers['X-CSRF-Token']).toBe('csrf-from-B');
    expect(Keychain.setGenericPassword).toHaveBeenCalledWith(
      'csrf_token',
      'csrf-from-B',
      expect.objectContaining({storage: 'KeystoreAESGCM_NoAuth'}),
    );
    expect(mockKeychain).toEqual({
      'csrf_token:coffeeshop.chat': 'csrf-test-token',
      'csrf_token:chat.example.org': 'csrf-from-B',
    });

    mockServer = A;
    await apiClient.post('/api/x', { a: 1 });
    expect(fetchMock.mock.calls[2][0]).toBe('https://coffeeshop.chat/api/x');
    expect(fetchMock.mock.calls[2][1].headers['X-CSRF-Token']).toBe('csrf-test-token');
  });

  it('a reply that arrives after a switch is filed under the server that sent it', async () => {
    let reply!: (value: unknown) => void;
    fetchMock.mockReturnValueOnce(new Promise(resolve => (reply = resolve)));
    const pending = apiClient.get('/api/users/me'); // sent to A
    // Let the request reach fetch, then switch before the reply comes back.
    for (let i = 0; i < 5; i++) {
      await Promise.resolve();
    }
    expect(fetchMock.mock.calls[0][0]).toBe('https://coffeeshop.chat/api/users/me');
    mockServer = B;
    reply(okResponse({ id: 'u1' }, { 'X-CSRF-Token': 'rotated-on-A' }));
    await pending;
    expect(mockKeychain['csrf_token:coffeeshop.chat']).toBe('rotated-on-A');
    expect(mockKeychain['csrf_token:chat.example.org']).toBeUndefined();
  });
});

describe('apiClient.clearSession', () => {
  beforeEach(() => {
    mockCookies[A] = {
      sessionToken: { name: 'sessionToken', value: 'SESSION-ON-A' },
      other: { name: 'other', value: '1' },
    };
    mockCookies[B] = { sessionToken: { name: 'sessionToken', value: 'SESSION-ON-B' } };
    mockKeychain['csrf_token:chat.example.org'] = 'csrf-from-B';
  });

  it("iOS: removes the active server's cookies by name and nothing else", async () => {
    const ios = jest.replaceProperty(Platform, 'OS', 'ios');
    try {
      await apiClient.clearSession();
    } finally {
      ios.restore();
    }
    expect((CookieManager.clearByName as jest.Mock).mock.calls).toEqual([
      [A, 'sessionToken'],
      [A, 'other'],
    ]);
    expect(CookieManager.clearAll).not.toHaveBeenCalled();
    expect(mockKeychain).toEqual({ 'csrf_token:chat.example.org': 'csrf-from-B' });
  });

  it('Android: expires both host-only and legacy domain cookies for the selected server', async () => {
    const android = jest.replaceProperty(Platform, 'OS', 'android');
    try {
      await apiClient.clearSession();
    } finally {
      android.restore();
    }
    expect((CookieManager.setFromResponse as jest.Mock).mock.calls).toEqual([
      [A, 'sessionToken=; Path=/; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT'],
      [A, 'sessionToken=; Domain=coffeeshop.chat; Path=/; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT'],
      [A, 'other=; Path=/; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT'],
      [A, 'other=; Domain=coffeeshop.chat; Path=/; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT'],
    ]);
    expect(CookieManager.clearByName).not.toHaveBeenCalled();
    expect(CookieManager.clearAll).not.toHaveBeenCalled();
  });

  it('forgets the CSRF token it held in memory for that server', async () => {
    await apiClient.post('/api/x', { a: 1 }); // caches A's token in memory
    await apiClient.clearSession();
    expect(await apiClient.getCsrfToken()).toBeNull();
  });

  it("a 401 clears the session of the server that answered, not another server's", async () => {
    mockServer = B;
    fetchMock.mockResolvedValueOnce({
      ok: false,
      status: 401,
      text: async () => JSON.stringify({ message: 'unauthorized' }),
      headers: { get: () => null },
    });
    await expect(apiClient.get('/api/users/me')).rejects.toThrow('Session expired');
    if (Platform.OS === 'ios') {
      expect((CookieManager.clearByName as jest.Mock).mock.calls).toEqual([[B, 'sessionToken']]);
    } else {
      expect((CookieManager.setFromResponse as jest.Mock).mock.calls).toEqual([
        [B, 'sessionToken=; Path=/; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT'],
        [B, 'sessionToken=; Domain=chat.example.org; Path=/; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT'],
      ]);
    }
    expect(mockKeychain).toEqual({ 'csrf_token:coffeeshop.chat': 'csrf-test-token' });
  });
});

it('keeps the signup retry cookie scoped and preserves expiry alongside the session', async () => {
  const android = jest.replaceProperty(Platform, 'OS', 'android');
  try {
    const signup = '/api/users/anonymous';
    const budget = 'signupBudget=abc; Path=/api/users/anonymous; Expires=Sun, 20 Dec 2026 02:00:00 GMT; HttpOnly';
    fetchMock.mockResolvedValueOnce(okResponse({}, {'set-cookie': budget + ', sessionToken=ok; Path=/'}));
    mockCookies[A + signup] = {signupBudget: {name: 'signupBudget', value: 'abc'}};
    await apiClient.post(signup, {});
    expect(fetchMock.mock.calls[0][1].headers.Cookie).toBe('signupBudget=abc');
    expect(CookieManager.setFromResponse).toHaveBeenCalledWith(A, budget);
    expect(CookieManager.setFromResponse).toHaveBeenCalledWith(A, 'sessionToken=ok; Path=/');
    expect(CookieManager.set).not.toHaveBeenCalled();
    mockCookies[A] = mockCookies[A + signup];
    await apiClient.get('/api/users/me');
    expect(fetchMock.mock.calls[1][1].headers.Cookie).toBeUndefined();
  } finally {
    android.restore();
  }
});

it('preserves iOS session attributes and expiration on rotation and sign-out', async () => {
  const ios = jest.replaceProperty(Platform, 'OS', 'ios');
  const session = 'sessionToken=abc==; Path=/; Max-Age=3600; Secure; HttpOnly; SameSite=Strict';
  const expired = 'sessionToken=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly';
  try {
    for (const header of [session, expired]) {
      fetchMock.mockResolvedValueOnce(okResponse({}, {'set-cookie': header}));
      await apiClient.get('/api/users/me');
    }
    expect(jest.mocked(CookieManager.setFromResponse).mock.calls).toEqual([
      [A, session],
      [A, expired],
    ]);
    expect(CookieManager.set).not.toHaveBeenCalled();
  } finally {
    ios.restore();
  }
});

it('Android removes the legacy domain cookie before storing a host-only session', async () => {
  const android = jest.replaceProperty(Platform, 'OS', 'android');
  const server = 'https://chat.example.org:8443';
  const session = 'sessionToken=abc==; Path=/; Max-Age=3600; Secure; HttpOnly; SameSite=Strict';
  try {
    mockServer = server;
    fetchMock.mockResolvedValueOnce(okResponse({}, {'set-cookie': session}));
    await apiClient.get('/api/users/me');
    expect(jest.mocked(CookieManager.setFromResponse).mock.calls).toEqual([
      [server, 'sessionToken=; Domain=chat.example.org; Path=/; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT'],
      [server, session],
    ]);
    expect(CookieManager.set).not.toHaveBeenCalled();
  } finally {
    android.restore();
  }
});

it('lets iOS attach native cookies exactly once for signup, session checks, CSRF and writes', async () => {
  const ios = jest.replaceProperty(Platform, 'OS', 'ios');
  try {
    mockCookies[A] = {sessionToken: {name: 'sessionToken', value: 'native-only'}};
    const signup = '/api/users/anonymous';
    mockCookies[A + signup] = {signupBudget: {name: 'signupBudget', value: 'budget'}};
    await apiClient.post(signup, {});
    await apiClient.get('/api/users/me');
    await apiClient.refreshCsrfToken();
    await apiClient.post('/api/posts', {content: 'test'});
    expect(fetchMock.mock.calls).toHaveLength(4);
    for (const [, options] of fetchMock.mock.calls) {
      expect(options.credentials).toBe('include');
      expect(options.headers).not.toHaveProperty('Cookie');
    }
  } finally {
    ios.restore();
  }
});

describe('signing in and resetting a password while signed out', () => {
  beforeEach(() => {
    for (const key of Object.keys(mockKeychain)) delete mockKeychain[key];
  });

  it.each(['/api/auth/login', '/api/auth/password-reset', '/api/auth/password-reset/tok123'])(
    'posts to %s without a security token',
    async endpoint => {
      await apiClient.post(endpoint, {a: 1});
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(fetchMock.mock.calls[0][0]).toBe(`${A}${endpoint}`);
    },
  );

  it('shows why a sign-in was refused instead of "Session expired"', async () => {
    fetchMock.mockResolvedValueOnce({
      ok: false,
      status: 401,
      text: async () => JSON.stringify({message: 'Account locked. Try again in 15 minutes.'}),
      headers: {get: () => null},
    });
    await expect(apiClient.post('/api/auth/login', {})).rejects.toMatchObject({
      status: 401,
      message: '401: Account locked. Try again in 15 minutes.',
    });
  });
});

describe('a refused request keeps what the server said', () => {
  it('carries the status, the code and the wait on the error', async () => {
    fetchMock.mockResolvedValueOnce({
      ok: false,
      status: 503,
      statusText: 'Service Unavailable',
      text: async () => JSON.stringify({code: 'SIGNUP_BUSY', message: 'All tables are occupied. Please try again in a minute.'}),
      headers: {get: (name: string) => (name === 'Retry-After' ? '60' : null)},
    });
    await expect(apiClient.get('/api/join/policy')).rejects.toMatchObject({
      name: 'ApiError',
      message: '503: All tables are occupied. Please try again in a minute.',
      status: 503,
      code: 'SIGNUP_BUSY',
      retryAfterSeconds: 60,
    });
  });

  it('leaves code and wait empty for a plain-text refusal', async () => {
    fetchMock.mockResolvedValueOnce({
      ok: false,
      status: 429,
      statusText: 'Too Many Requests',
      text: async () => 'Too many sign-up attempts. Please try again later.',
      headers: {get: () => null},
    });
    const error: any = await apiClient.get('/api/join/policy').catch(e => e);
    expect(error.message).toBe('429: Too many sign-up attempts. Please try again later.');
    expect(error.status).toBe(429);
    expect(error.code).toBeUndefined();
    expect(error.retryAfterSeconds).toBeUndefined();
  });
});
