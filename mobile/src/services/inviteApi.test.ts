const mockGet = jest.fn();
const mockPost = jest.fn();
jest.mock('./apiClient', () => ({
  apiClient: {
    get: (...a: any[]) => mockGet(...a),
    post: (...a: any[]) => mockPost(...a),
  },
}));

import {inviteApi, InviteRequestRateLimitError} from './inviteApi';

beforeEach(() => {
  mockGet.mockReset();
  mockPost.mockReset();
});

describe('inviteApi.required', () => {
  it('returns the server flag when reachable', async () => {
    mockGet.mockResolvedValue({required: false});
    expect(await inviteApi.required()).toBe(false);
    expect(mockGet).toHaveBeenCalledWith('/api/invite/required');
  });
  it('FAILS CLOSED: any error means the gate is required', async () => {
    mockGet.mockRejectedValue(new Error('network down'));
    expect(await inviteApi.required()).toBe(true);
  });
  it('fails closed on a malformed body too', async () => {
    mockGet.mockResolvedValue({});
    expect(await inviteApi.required()).toBe(true);
  });
});

describe('inviteApi.validate', () => {
  it('POSTs the code and returns valid', async () => {
    mockPost.mockResolvedValue({valid: true});
    expect(await inviteApi.validate('ABCD-1234')).toBe(true);
    expect(mockPost).toHaveBeenCalledWith('/api/invite/validate', {code: 'ABCD-1234'});
  });
  it('propagates errors (network/5xx are not the same as an invalid code)', async () => {
    mockPost.mockRejectedValue(new Error('500: boom'));
    await expect(inviteApi.validate('ABCD-1234')).rejects.toThrow('500: boom');
  });
});

describe('inviteApi.request', () => {
  it('POSTs email + attestation (message optional)', async () => {
    mockPost.mockResolvedValue({message: 'Thanks'});
    await inviteApi.request({email: 'a@b.co', ageAttested: true});
    expect(mockPost).toHaveBeenCalledWith('/api/invite/request', {
      email: 'a@b.co',
      message: undefined,
      ageAttested: true,
    });
  });
  it('maps a 429 to InviteRequestRateLimitError', async () => {
    mockPost.mockRejectedValue(new Error('429: Too many requests. Please try again later.'));
    await expect(inviteApi.request({email: 'a@b.co', ageAttested: true})).rejects.toBeInstanceOf(
      InviteRequestRateLimitError,
    );
  });
  it('propagates other errors unchanged', async () => {
    mockPost.mockRejectedValue(new Error('400: A valid email and 18+ confirmation are required'));
    await expect(inviteApi.request({email: 'nope', ageAttested: true})).rejects.toThrow('400');
  });
});

describe('inviteApi.requiredCached', () => {
  it('fetches once and reuses the settled result', async () => {
    mockGet.mockResolvedValue({required: true});
    expect(await inviteApi.requiredCached()).toBe(true);
    expect(await inviteApi.requiredCached()).toBe(true);
    expect(mockGet).toHaveBeenCalledTimes(1);
  });
  it('fails closed like required()', async () => {
    mockGet.mockRejectedValue(new Error('down'));
    jest.resetModules();
    const fresh = require('./inviteApi');
    expect(await fresh.inviteApi.requiredCached()).toBe(true);
  });
  it('asks again once the cache is dropped (a switch to a different server)', async () => {
    inviteApi.clearRequiredCache();
    mockGet.mockResolvedValue({required: false});
    expect(await inviteApi.requiredCached()).toBe(false);
    expect(await inviteApi.requiredCached()).toBe(false);
    expect(mockGet).toHaveBeenCalledTimes(1);

    inviteApi.clearRequiredCache();
    mockGet.mockResolvedValue({required: true});
    expect(await inviteApi.requiredCached()).toBe(true);
    expect(mockGet).toHaveBeenCalledTimes(2);
  });
});
