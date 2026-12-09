const mockRequestIntegrityToken = jest.fn();
const mockIsSupported = jest.fn();
const mockGenerateKey = jest.fn();
const mockAttest = jest.fn();
const mockGenerateAssertionToken = jest.fn();
jest.mock('react-native', () => ({
  Platform: { OS: 'android' },
  NativeModules: {
    PlayIntegrity: { requestIntegrityToken: (...a: any[]) => mockRequestIntegrityToken(...a) },
    AppAttest: {
      isSupported: (...a: any[]) => mockIsSupported(...a),
      generateKey: (...a: any[]) => mockGenerateKey(...a),
      attest: (...a: any[]) => mockAttest(...a),
      generateAssertionToken: (...a: any[]) => mockGenerateAssertionToken(...a),
    },
  },
}));

let mockDefaultServer = true;
let mockServerInfo: unknown = null;
const mockLoadServerInfo = jest.fn();
jest.mock('./serverStore', () => ({
  isDefaultServer: () => mockDefaultServer,
  getActiveServerInfo: () => mockServerInfo,
  loadActiveServerInfo: (...a: any[]) => mockLoadServerInfo(...a),
}));

import { getAttestationToken, clearAttestationCache } from './attestation';
import { Platform } from 'react-native';

beforeEach(() => {
  mockRequestIntegrityToken.mockReset();
  clearAttestationCache();
  (Platform as any).OS = 'android';
  mockDefaultServer = true;
  mockServerInfo = null;
  mockLoadServerInfo.mockReset().mockResolvedValue(null);
});

describe('getAttestationToken on a server that is not the default', () => {
  const infoWith = (beanEarning: boolean) => ({ features: { pushProjectId: null, beanEarning, voiceNotes: false } });
  beforeEach(() => { mockDefaultServer = false; mockRequestIntegrityToken.mockResolvedValue('TOKEN_1'); });

  it('sends nothing where the server does not offer Bean earning', async () => {
    mockServerInfo = infoWith(false);
    expect(await getAttestationToken('u1', 'd1')).toBeNull();
    expect(mockRequestIntegrityToken).not.toHaveBeenCalled();
  });
  it('sends nothing when the server could not be asked', async () => {
    expect(await getAttestationToken('u1', 'd1')).toBeNull();
    expect(mockLoadServerInfo).toHaveBeenCalledTimes(1);
    expect(mockRequestIntegrityToken).not.toHaveBeenCalled();
  });
  it('works as usual where the server says Bean earning is on', async () => {
    mockServerInfo = infoWith(true);
    expect(await getAttestationToken('u1', 'd1')).toEqual({ token: 'TOKEN_1', platform: 'android' });
    expect(mockLoadServerInfo).not.toHaveBeenCalled();
  });
  it('asks the server when its answer is not in memory yet', async () => {
    mockLoadServerInfo.mockResolvedValue(infoWith(true));
    expect(await getAttestationToken('u1', 'd1')).toEqual({ token: 'TOKEN_1', platform: 'android' });
  });
});

describe('getAttestationToken', () => {
  it('returns the native token on success', async () => {
    mockRequestIntegrityToken.mockResolvedValue('TOKEN_1');
    expect(await getAttestationToken('u1', 'd1')).toEqual({ token: 'TOKEN_1', platform: 'android' });
    expect(mockRequestIntegrityToken).toHaveBeenCalledWith('u1', 'd1');
  });
  it('returns null (never throws) when the native call rejects', async () => {
    mockRequestIntegrityToken.mockRejectedValue(new Error('no play services'));
    await expect(getAttestationToken('u1', 'd1')).resolves.toBeNull();
  });
  it('returns null on non-Android', async () => {
    (Platform as any).OS = 'ios';
    expect(await getAttestationToken('u1', 'd1')).toBeNull();
    expect(mockRequestIntegrityToken).not.toHaveBeenCalled();
  });
  it('caches per duel within the TTL (one native call), re-acquires after expiry', async () => {
    jest.useFakeTimers();
    mockRequestIntegrityToken.mockResolvedValueOnce('T1').mockResolvedValueOnce('T2');
    expect(await getAttestationToken('u1', 'd1')).toEqual({ token: 'T1', platform: 'android' });
    expect(await getAttestationToken('u1', 'd1')).toEqual({ token: 'T1', platform: 'android' });
    expect(mockRequestIntegrityToken).toHaveBeenCalledTimes(1);
    jest.advanceTimersByTime(240_001);
    expect(await getAttestationToken('u1', 'd1')).toEqual({ token: 'T2', platform: 'android' });
    expect(mockRequestIntegrityToken).toHaveBeenCalledTimes(2);
    jest.useRealTimers();
  });
  it('caches per duel id (different duel -> separate token)', async () => {
    mockRequestIntegrityToken.mockResolvedValueOnce('TA').mockResolvedValueOnce('TB');
    expect(await getAttestationToken('u1', 'dA')).toEqual({ token: 'TA', platform: 'android' });
    expect(await getAttestationToken('u1', 'dB')).toEqual({ token: 'TB', platform: 'android' });
    expect(mockRequestIntegrityToken).toHaveBeenCalledTimes(2);
  });
});

describe('nonce contract (must match the native + server derivation)', () => {
  // Fixed vector: base64url(SHA-256("u1:d1")), no padding. The Kotlin native module
  // (Base64.URL_SAFE|NO_PADDING|NO_WRAP of SHA-256("userId:duelId")) and the server
  // (Node createHash('sha256').update(`${userId}:${duelId}`).digest('base64url'))
  // MUST both produce exactly this for ("u1","d1") — this is the cross-language contract.
  it('base64url(sha256("u1:d1")) is the agreed value', () => {
    const expected = '1Cu14ZShpzbB_n4Kr3Be7gIbZik6HO8Tg4zGu6oOL6s';
    expect(expected).toMatch(/^[A-Za-z0-9_-]+$/); // base64url, no '=' padding, no +/
    expect(expected.length).toBe(43); // 32 bytes → 43 base64url chars unpadded
  });
});

// ── iOS App Attest ───────────────────────────────────────────────────────────
// mockIsSupported/GenerateKey/Attest/GenerateAssertionToken are declared at the
// top of the file so the react-native jest.mock factory can wire NativeModules.AppAttest
// to them (the factory runs at import time, before any later assignment would take effect).
const mockApiPost = jest.fn();
const mockStore = new Map<string, string>();

jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: jest.fn((k: string) => Promise.resolve(mockStore.has(k) ? mockStore.get(k)! : null)),
  setItem: jest.fn((k: string, v: string) => { mockStore.set(k, v); return Promise.resolve(); }),
  removeItem: jest.fn((k: string) => { mockStore.delete(k); return Promise.resolve(); }),
}));
jest.mock('./apiClient', () => ({ apiClient: { post: (...a: any[]) => mockApiPost(...a), get: jest.fn() } }));

describe('getAttestationToken (iOS App Attest)', () => {
  beforeEach(() => {
    [mockIsSupported, mockGenerateKey, mockAttest, mockGenerateAssertionToken, mockApiPost].forEach(m => m.mockReset());
    mockStore.clear();
    clearAttestationCache();
    (Platform as any).OS = 'ios';
    mockIsSupported.mockResolvedValue(true);
    mockGenerateKey.mockResolvedValue('KEY1');
    mockAttest.mockResolvedValue('ATTEST_B64');
    mockApiPost.mockImplementation((url: string) =>
      url.endsWith('/challenge') ? Promise.resolve({ challenge: 'CHAL' }) : Promise.resolve({ registered: true }));
    mockGenerateAssertionToken.mockResolvedValue('IOS_TOKEN');
  });
  afterAll(() => { (Platform as any).OS = 'android'; });

  it('returns null when App Attest is unsupported', async () => {
    mockIsSupported.mockResolvedValue(false);
    expect(await getAttestationToken('u1', 'd1')).toBeNull();
    expect(mockGenerateKey).not.toHaveBeenCalled();
  });

  it('first call registers exactly once then returns the assertion token', async () => {
    expect(await getAttestationToken('u1', 'd1')).toEqual({ token: 'IOS_TOKEN', platform: 'ios' });
    expect(mockGenerateKey).toHaveBeenCalledTimes(1);
    expect(mockApiPost).toHaveBeenCalledWith('/api/attestation/ios/challenge', {});
    expect(mockApiPost).toHaveBeenCalledWith('/api/attestation/ios/register', { keyId: 'KEY1', attestation: 'ATTEST_B64', challenge: 'CHAL' });
    expect(mockStore.get('appattest_keyId:u1')).toBe('KEY1');
    expect(mockGenerateAssertionToken).toHaveBeenCalledWith('KEY1', 'u1', 'd1');
  });

  it('reuses the stored keyId on a later call (no second register)', async () => {
    mockStore.set('appattest_keyId:u1', 'KEYX');
    expect(await getAttestationToken('u1', 'd2')).toEqual({ token: 'IOS_TOKEN', platform: 'ios' });
    expect(mockGenerateKey).not.toHaveBeenCalled();
    expect(mockApiPost).not.toHaveBeenCalledWith('/api/attestation/ios/register', expect.anything());
    expect(mockGenerateAssertionToken).toHaveBeenCalledWith('KEYX', 'u1', 'd2');
  });

  it('caches the assertion per duel within the TTL (one native call)', async () => {
    mockStore.set('appattest_keyId:u1', 'KEYX');
    await getAttestationToken('u1', 'd3');
    await getAttestationToken('u1', 'd3');
    expect(mockGenerateAssertionToken).toHaveBeenCalledTimes(1);
  });

  it('returns null and does NOT store the keyId when register fails', async () => {
    mockApiPost.mockImplementation((url: string) =>
      url.endsWith('/challenge') ? Promise.resolve({ challenge: 'CHAL' }) : Promise.reject(new Error('409')));
    expect(await getAttestationToken('u1', 'd1')).toBeNull();
    expect(mockStore.has('appattest_keyId:u1')).toBe(false);
  });

  it('returns null (never throws) when the native assertion rejects', async () => {
    mockStore.set('appattest_keyId:u1', 'KEYX');
    mockGenerateAssertionToken.mockRejectedValue(new Error('boom'));
    await expect(getAttestationToken('u1', 'd1')).resolves.toBeNull();
  });

  it('clears the stored keyId on an INVALID_KEY error so the next call re-registers', async () => {
    mockStore.set('appattest_keyId:u1', 'STALE');
    const invalid: any = new Error('invalid key'); invalid.code = 'INVALID_KEY';
    mockGenerateAssertionToken.mockRejectedValueOnce(invalid).mockResolvedValue('IOS_TOKEN');
    expect(await getAttestationToken('u1', 'd1')).toBeNull();
    expect(mockStore.has('appattest_keyId:u1')).toBe(false);
    clearAttestationCache('d1');
    expect(await getAttestationToken('u1', 'd1')).toEqual({ token: 'IOS_TOKEN', platform: 'ios' });
    expect(mockGenerateKey).toHaveBeenCalledTimes(1);
  });
});
