import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../client/src/lib/queryClient';
import { choiceLabel, fetchSignupFull, formatCountdown, refusalKind } from '../../client/src/lib/signupHold';

afterEach(() => { vi.unstubAllGlobals(); });

describe('refusalKind', () => {
  it('recognises the two refusals that are not the visitor\'s fault', () => {
    expect(refusalKind(new ApiError(503, 'All tables are occupied.', 'SIGNUP_BUSY'))).toBe('full');
    expect(refusalKind(new ApiError(429, 'Too many accounts created from this IP', 'SIGNUP_NETWORK_LIMIT'))).toBe('network');
  });

  it('leaves every other error to the existing handling', () => {
    expect(refusalKind(new ApiError(503, 'Registrations are temporarily paused.'))).toBeNull();
    expect(refusalKind(new ApiError(429, 'Too many sign-up attempts. Please try again later.'))).toBeNull();
    expect(refusalKind(new ApiError(500, 'boom', 'SIGNUP_BUSY'))).toBeNull();
    expect(refusalKind(new ApiError(409, 'Username already taken'))).toBeNull();
    expect(refusalKind(new Error('network down'))).toBeNull();
    expect(refusalKind(null)).toBeNull();
    expect(refusalKind('SIGNUP_BUSY')).toBeNull();
  });
});

describe('ApiError', () => {
  it('carries the wait the server asked for', () => {
    expect(new ApiError(503, 'busy', 'SIGNUP_BUSY', 60).retryAfterSeconds).toBe(60);
    expect(new ApiError(503, 'busy', 'SIGNUP_BUSY').retryAfterSeconds).toBeUndefined();
  });
});

describe('formatCountdown', () => {
  it('shows minutes and two-digit seconds', () => {
    expect(formatCountdown(60)).toBe('1:00');
    expect(formatCountdown(42)).toBe('0:42');
    expect(formatCountdown(5)).toBe('0:05');
    expect(formatCountdown(0)).toBe('0:00');
    expect(formatCountdown(-3)).toBe('0:00');
    expect(formatCountdown(59.4)).toBe('0:59');
  });
});

describe('choiceLabel', () => {
  it('names the location option the visitor picked', () => {
    expect(choiceLabel({ latitude: 23.8, longitude: 90.4 })).toEqual({ opt: 'a', label: 'Allow location' });
    expect(choiceLabel({ latitude: null, country: 'Bangladesh', city: 'Dhaka' })).toEqual({ opt: 'b', label: 'Pick a city' });
    expect(choiceLabel({ latitude: null, longitude: null, country: null, city: null })).toEqual({ opt: 'c', label: 'Anywhere on earth' });
    expect(choiceLabel({})).toEqual({ opt: 'c', label: 'Anywhere on earth' });
  });
});

describe('fetchSignupFull', () => {
  const answer = (body: unknown, status = 200) =>
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(body), { status })));

  it('is true only for an explicit yes', async () => {
    answer({ full: true });
    expect(await fetchSignupFull()).toBe(true);
    answer({ full: false });
    expect(await fetchSignupFull()).toBe(false);
  });

  it('never rejects: any failure means no notice', async () => {
    answer({ full: 'yes' });
    expect(await fetchSignupFull()).toBe(false);
    answer({ full: true }, 500);
    expect(await fetchSignupFull()).toBe(false);
    vi.stubGlobal('fetch', vi.fn(async () => new Response('<html>', { status: 200 })));
    expect(await fetchSignupFull()).toBe(false);
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
    expect(await fetchSignupFull()).toBe(false);
  });

  it('asks the public status endpoint', async () => {
    const fetchMock = vi.fn(async () => new Response('{"full":false}'));
    vi.stubGlobal('fetch', fetchMock);
    await fetchSignupFull();
    expect(fetchMock).toHaveBeenCalledWith('/api/signup/status', expect.objectContaining({ cache: 'no-store' }));
  });
});
