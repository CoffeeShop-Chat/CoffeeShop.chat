const fetchMock = jest.fn();
(globalThis as any).fetch = fetchMock;
jest.mock('@react-native-cookies/cookies', () => ({
  __esModule: true,
  default: {
    get: jest.fn().mockResolvedValue({}),
    set: jest.fn(),
    clearAll: jest.fn(),
  },
}));
jest.mock('react-native-keychain', () => ({
  getGenericPassword: jest
    .fn()
    .mockResolvedValue({ password: 'csrf-test-token' }),
  setGenericPassword: jest.fn(),
  resetGenericPassword: jest.fn(),
}));

import { apiClient } from './apiClient';

beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockResolvedValue({
    ok: true,
    text: async () => JSON.stringify({ ok: true }),
    headers: { get: () => null },
  });
  // Reset internal CSRF token cache so Keychain mock is consulted each time
  (apiClient as any).csrfToken = null;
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
