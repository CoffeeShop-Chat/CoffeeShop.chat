const mockGet = jest.fn();
const mockPost = jest.fn();
jest.mock('./apiClient', () => ({
  apiClient: {
    get: (...a: any[]) => mockGet(...a),
    post: (...a: any[]) => mockPost(...a),
  },
}));

import {joinApi, JoinCheckRateLimitError} from './joinApi';

const cafe = {rule: 'nearby_or_code', venueName: 'Riverside Café', radiusMeters: 500};

beforeEach(() => {
  mockGet.mockReset();
  mockPost.mockReset();
  joinApi.clearPolicyCache();
});

afterEach(() => {
  jest.useRealTimers();
});

/** Lets the waits between tries (1 s, 2 s) and the 6 s limit pass on fake time. */
async function settle<T>(promise: Promise<T>): Promise<T> {
  for (let i = 0; i < 30; i++) {
    await jest.advanceTimersByTimeAsync(1000);
  }
  return promise;
}

// Until 2026-12-29 any failed read was turned into the rule "code", so an open
// server showed the invitation screen during every hiccup. A failed read is now
// null; the server alone decides at account creation.
describe('joinApi.policy', () => {
  it('returns the server policy', async () => {
    mockGet.mockResolvedValue(cafe);
    expect(await joinApi.policy()).toEqual(cafe);
    expect(mockGet).toHaveBeenCalledTimes(1);
    expect(mockGet.mock.calls[0][0]).toBe('/api/join/policy');
  });

  it('answers null, never a guessed rule, after three tries when the server cannot be reached', async () => {
    jest.useFakeTimers();
    mockGet.mockRejectedValue(new Error('Network request failed'));
    expect(await settle(joinApi.policy())).toBeNull();
    expect(mockGet).toHaveBeenCalledTimes(3);
  });

  it('answers null for a 503 and for a body that is not a rule', async () => {
    jest.useFakeTimers();
    mockGet.mockRejectedValue(new Error('503: All tables are occupied.'));
    expect(await settle(joinApi.policy())).toBeNull();
    mockGet.mockReset();
    mockGet.mockResolvedValue({data: '<html>Sign in to Wi-Fi</html>'});
    expect(await settle(joinApi.policy())).toBeNull();
    expect(mockGet).toHaveBeenCalledTimes(3);
  });

  it('takes the first good answer, waiting 1 s and then 2 s between tries', async () => {
    jest.useFakeTimers();
    mockGet
      .mockRejectedValueOnce(new Error('Network request failed'))
      .mockRejectedValueOnce(new Error('502: Bad Gateway'))
      .mockResolvedValueOnce(cafe);
    const result = joinApi.policy();
    await jest.advanceTimersByTimeAsync(0);
    expect(mockGet).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(999);
    expect(mockGet).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(1);
    expect(mockGet).toHaveBeenCalledTimes(2);
    await jest.advanceTimersByTimeAsync(1999);
    expect(mockGet).toHaveBeenCalledTimes(2);
    await jest.advanceTimersByTimeAsync(1);
    expect(mockGet).toHaveBeenCalledTimes(3);
    expect(await result).toEqual(cafe);
  });

  it('gives up on a request that never answers: each try is cancelled after 6 s', async () => {
    jest.useFakeTimers();
    const signals: AbortSignal[] = [];
    mockGet.mockImplementation(
      (_endpoint: string, _headers: unknown, signal: AbortSignal) =>
        new Promise((_resolve, reject) => {
          signals.push(signal);
          signal.addEventListener('abort', () => reject(Object.assign(new Error('Aborted'), {name: 'AbortError'})));
        }),
    );
    const result = joinApi.policy();
    await jest.advanceTimersByTimeAsync(5999);
    expect(signals).toHaveLength(1);
    expect(signals[0].aborted).toBe(false);
    await jest.advanceTimersByTimeAsync(1);
    expect(signals[0].aborted).toBe(true);
    expect(await settle(result)).toBeNull();
    expect(mockGet).toHaveBeenCalledTimes(3);
  });
});

describe('joinApi.policyCached', () => {
  it('fetches once per app run, until the cache is cleared', async () => {
    mockGet.mockResolvedValue(cafe);
    await joinApi.policyCached();
    await joinApi.policyCached();
    expect(mockGet).toHaveBeenCalledTimes(1);
    joinApi.clearPolicyCache();
    await joinApi.policyCached();
    expect(mockGet).toHaveBeenCalledTimes(2);
  });
});

describe('joinApi.policyCached — failures are not cached', () => {
  it('a read that fails resolves null, and the next call reads again', async () => {
    jest.useFakeTimers();
    mockGet.mockRejectedValue(new Error('Network request failed'));
    expect(await settle(joinApi.policyCached())).toBeNull();
    expect(mockGet).toHaveBeenCalledTimes(3);
    mockGet.mockReset();
    mockGet.mockResolvedValue(cafe);
    expect(await joinApi.policyCached()).toEqual(cafe);
    expect(mockGet).toHaveBeenCalledTimes(1);
  });
  it('a malformed body is not cached either', async () => {
    jest.useFakeTimers();
    mockGet.mockResolvedValue({});
    expect(await settle(joinApi.policyCached())).toBeNull();
    mockGet.mockReset();
    mockGet.mockResolvedValue(cafe);
    expect(await joinApi.policyCached()).toEqual(cafe);
  });
  it('concurrent callers share one in-flight request', async () => {
    mockGet.mockResolvedValue(cafe);
    await Promise.all([joinApi.policyCached(), joinApi.policyCached()]);
    expect(mockGet).toHaveBeenCalledTimes(1);
  });
});

describe('joinApi.checkNearby', () => {
  it('POSTs the position and returns the yes/no', async () => {
    mockPost.mockResolvedValue({nearby: true});
    expect(await joinApi.checkNearby(23.81, 90.41)).toBe(true);
    expect(mockPost).toHaveBeenCalledWith('/api/join/check', {latitude: 23.81, longitude: 90.41});
    mockPost.mockResolvedValue({nearby: false});
    expect(await joinApi.checkNearby(0, 0)).toBe(false);
    mockPost.mockResolvedValue({});
    expect(await joinApi.checkNearby(0, 0)).toBe(false);
  });
  it('surfaces 429 as JoinCheckRateLimitError and propagates other errors', async () => {
    mockPost.mockRejectedValue(new Error('429: Too many attempts. Please slow down.'));
    await expect(joinApi.checkNearby(0, 0)).rejects.toBeInstanceOf(JoinCheckRateLimitError);
    mockPost.mockRejectedValue(new Error('500: boom'));
    await expect(joinApi.checkNearby(0, 0)).rejects.toThrow('500: boom');
  });
});
