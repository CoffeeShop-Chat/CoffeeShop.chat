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

describe('joinApi.policy', () => {
  it('returns the server policy', async () => {
    mockGet.mockResolvedValue(cafe);
    expect(await joinApi.policy()).toEqual(cafe);
    expect(mockGet).toHaveBeenCalledWith('/api/join/policy');
  });
  it('FAILS CLOSED: any error means a code is required', async () => {
    mockGet.mockRejectedValue(new Error('network down'));
    expect((await joinApi.policy()).rule).toBe('code');
  });
  it('fails closed on a malformed body too', async () => {
    mockGet.mockResolvedValue({});
    expect((await joinApi.policy()).rule).toBe('code');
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
  it('a rejected fetch resolves fail-closed, and the next call fetches again', async () => {
    mockGet.mockRejectedValueOnce(new Error('network down')).mockResolvedValueOnce(cafe);
    expect((await joinApi.policyCached()).rule).toBe('code');
    expect(await joinApi.policyCached()).toEqual(cafe);
    expect(mockGet).toHaveBeenCalledTimes(2);
  });
  it('a malformed body is not cached either', async () => {
    mockGet.mockResolvedValueOnce({}).mockResolvedValueOnce(cafe);
    expect((await joinApi.policyCached()).rule).toBe('code');
    expect(await joinApi.policyCached()).toEqual(cafe);
    expect(mockGet).toHaveBeenCalledTimes(2);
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
