jest.mock('@services/serverStore', () => ({
  getActiveServer: () => 'http://localhost:5001',
}));

import {resolveAvatarUrl} from './avatarUrl';

describe('resolveAvatarUrl', () => {
  it('passes absolute URLs through untouched', () => {
    expect(resolveAvatarUrl('https://api.dicebear.com/7.x/bottts/png?seed=x')).toBe(
      'https://api.dicebear.com/7.x/bottts/png?seed=x',
    );
  });
  it('absolutizes the avatar-proxy path against the active server and requests PNG', () => {
    expect(resolveAvatarUrl('/api/avatars/u1/bottts/seed1')).toBe(
      'http://localhost:5001/api/avatars/u1/bottts/seed1?format=png',
    );
  });
  it('returns null for empty/missing/unknown-relative values', () => {
    expect(resolveAvatarUrl('')).toBeNull();
    expect(resolveAvatarUrl(null)).toBeNull();
    expect(resolveAvatarUrl(undefined)).toBeNull();
    expect(resolveAvatarUrl('/something/else')).toBeNull();
  });
});
