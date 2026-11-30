jest.mock('@services/apiClient', () => ({
  API_BASE_URL: 'http://localhost:5001',
}));

import {resolveAvatarUrl} from './avatarUrl';
import {API_BASE_URL} from '@services/apiClient';

describe('resolveAvatarUrl', () => {
  it('passes absolute URLs through untouched', () => {
    expect(resolveAvatarUrl('https://api.dicebear.com/7.x/bottts/png?seed=x')).toBe(
      'https://api.dicebear.com/7.x/bottts/png?seed=x',
    );
  });
  it('absolutizes the server avatar-proxy path and requests PNG', () => {
    expect(resolveAvatarUrl('/api/avatars/u1/bottts/seed1')).toBe(
      `${API_BASE_URL}/api/avatars/u1/bottts/seed1?format=png`,
    );
  });
  it('returns null for empty/missing/unknown-relative values', () => {
    expect(resolveAvatarUrl('')).toBeNull();
    expect(resolveAvatarUrl(null)).toBeNull();
    expect(resolveAvatarUrl(undefined)).toBeNull();
    expect(resolveAvatarUrl('/something/else')).toBeNull();
  });
});
