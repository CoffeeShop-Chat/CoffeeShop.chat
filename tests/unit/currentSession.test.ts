import { describe, expect, it, vi } from 'vitest';
import { checkCurrentSession } from '../../client/src/lib/currentSession';

function fakeResponse(status: number, body?: unknown): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as Response;
}

describe('checkCurrentSession', () => {
  it('restores a cookie session without requiring a cached client user', async () => {
    const user = { id: 'returning-user', username: 'returning_user', interests: [] };
    const fetchImpl = vi.fn(async () => fakeResponse(200, user));

    await expect(checkCurrentSession(fetchImpl as typeof fetch)).resolves.toEqual({
      status: 'authenticated',
      user,
    });
    expect(fetchImpl).toHaveBeenCalledWith('/api/users/me', expect.objectContaining({
      credentials: 'include',
      signal: expect.any(AbortSignal),
    }));
  });

  it('reports an absent or expired cookie as unauthenticated', async () => {
    const fetchImpl = vi.fn(async () => fakeResponse(401));

    await expect(checkCurrentSession(fetchImpl as typeof fetch)).resolves.toEqual({
      status: 'unauthenticated',
    });
  });

  it('does not treat temporary server or network failures as logout', async () => {
    const serverFailure = vi.fn(async () => fakeResponse(503));
    const networkFailure = vi.fn(async () => { throw new Error('offline'); });

    await expect(checkCurrentSession(serverFailure as typeof fetch)).resolves.toEqual({
      status: 'unavailable',
    });
    await expect(checkCurrentSession(networkFailure as typeof fetch)).resolves.toEqual({
      status: 'unavailable',
    });
  });

  it('distinguishes a safety hold from a lost session or an unrelated refusal', async () => {
    for (const [code,status] of [['SAFETY_REVIEW','underReview'], ['ACCOUNT_BANNED','banned'], ['UNRELATED','unavailable']]) {
      const fetchImpl = vi.fn(async () => fakeResponse(403,{code}));
      await expect(checkCurrentSession(fetchImpl as typeof fetch)).resolves.toEqual({status});
    }
  });

  it('aborts a hung session request after the configured timeout', async () => {
    vi.useFakeTimers();
    try {
      const fetchImpl = vi.fn((_: RequestInfo | URL, init?: RequestInit) => new Promise<Response>((_, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
      }));

      const result = checkCurrentSession(fetchImpl as typeof fetch, 5_000);
      await vi.advanceTimersByTimeAsync(5_000);

      await expect(result).resolves.toEqual({ status: 'unavailable' });
      expect((fetchImpl.mock.calls[0][1]?.signal as AbortSignal).aborted).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});
