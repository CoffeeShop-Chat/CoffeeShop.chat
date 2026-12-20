const mockGet = jest.fn().mockResolvedValue({});
const mockPost = jest.fn().mockResolvedValue({});
jest.mock('./apiClient', () => ({ apiClient: { post: (...a: any[]) => mockPost(...a), get: (...a: any[]) => mockGet(...a) } }));
const mockGetAttestationToken = jest.fn();
jest.mock('./attestation', () => ({ getAttestationToken: (...a: any[]) => mockGetAttestationToken(...a) }));

import { duelApi } from './duelApi';

beforeEach(() => { mockPost.mockClear().mockResolvedValue({}); mockGetAttestationToken.mockReset(); });

it('sends proof before the timer starts and skips proof in casual play', async () => {
  mockGetAttestationToken.mockResolvedValue({token: 'TOK', platform: 'ios'});
  await duelApi.next('d1', 'u1');
  expect(mockGet).toHaveBeenCalledWith('/api/duels/d1/next', {'x-attestation-token':'TOK', 'x-attestation-platform':'ios'});
  await duelApi.next('d1');
  expect(mockGet).toHaveBeenLastCalledWith('/api/duels/d1/next', undefined);
  expect(mockGetAttestationToken).toHaveBeenCalledTimes(1);
});

describe('duelApi.answer attestation headers', () => {
  it('attaches x-attestation headers when a token is available', async () => {
    mockGetAttestationToken.mockResolvedValue({ token: 'TOK', platform: 'android' });
    await duelApi.answer('d1', 'q1', 'A', 'u1');
    expect(mockGetAttestationToken).toHaveBeenCalledWith('u1', 'd1');
    expect(mockPost).toHaveBeenCalledWith('/api/duels/d1/answer', { questionId: 'q1', selectedAnswer: 'A' },
      { 'x-attestation-token': 'TOK', 'x-attestation-platform': 'android' });
  });
  it('sends no attestation headers when no token (null)', async () => {
    mockGetAttestationToken.mockResolvedValue(null);
    await duelApi.answer('d1', 'q1', 'A', 'u1');
    expect(mockPost).toHaveBeenCalledWith('/api/duels/d1/answer', { questionId: 'q1', selectedAnswer: 'A' }, undefined);
  });
  it('sends no headers and does not call attestation when userId is missing', async () => {
    await duelApi.answer('d1', 'q1', 'A', undefined);
    expect(mockGetAttestationToken).not.toHaveBeenCalled();
    expect(mockPost).toHaveBeenCalledWith('/api/duels/d1/answer', { questionId: 'q1', selectedAnswer: 'A' }, undefined);
  });
  it('attaches the ios platform header when the service reports ios', async () => {
    mockGetAttestationToken.mockResolvedValue({ token: 'IOSTOK', platform: 'ios' });
    await duelApi.answer('d1', 'q1', 'A', 'u1');
    expect(mockPost).toHaveBeenCalledWith('/api/duels/d1/answer', { questionId: 'q1', selectedAnswer: 'A' },
      { 'x-attestation-token': 'IOSTOK', 'x-attestation-platform': 'ios' });
  });
});
