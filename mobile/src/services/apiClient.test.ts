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

  it('Android: overwrites each cookie with an expired one (there is no delete-by-name there)', async () => {
    const android = jest.replaceProperty(Platform, 'OS', 'android');
    try {
      await apiClient.clearSession();
    } finally {
      android.restore();
    }
    expect((CookieManager.setFromResponse as jest.Mock).mock.calls).toEqual([
      [A, 'sessionToken=; Path=/; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT'],
      [A, 'other=; Path=/; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT'],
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
      ]);
    }
    expect(mockKeychain).toEqual({ 'csrf_token:coffeeshop.chat': 'csrf-test-token' });
  });
});

it('keeps the signup retry cookie scoped and preserves expiry alongside the session', async () => {
  const signup = '/api/users/anonymous';
  const budget = 'signupBudget=abc; Path=/api/users/anonymous; Expires=Sun, 20 Dec 2026 02:00:00 GMT; HttpOnly';
  fetchMock.mockResolvedValueOnce(okResponse({}, {'set-cookie': budget + ', sessionToken=ok; Path=/'}));
  mockCookies[A + signup] = {signupBudget: {name: 'signupBudget', value: 'abc'}};
  await apiClient.post(signup, {});
  expect(fetchMock.mock.calls[0][1].headers.Cookie).toBe('signupBudget=abc');
  expect(CookieManager.setFromResponse).toHaveBeenCalledWith(A, budget);
  expect(CookieManager.set).toHaveBeenCalledTimes(1);
  expect(CookieManager.set).toHaveBeenCalledWith(A, {name: 'sessionToken', value: 'ok'});
  mockCookies[A] = mockCookies[A + signup];
  await apiClient.get('/api/users/me');
  expect(fetchMock.mock.calls[1][1].headers.Cookie).toBeUndefined();
});
