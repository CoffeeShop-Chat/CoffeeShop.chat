import {parseDeepLink} from './parseDeepLink';

describe('parseDeepLink', () => {
  describe('verify-email (the link the server actually emails)', () => {
    it('parses the path-style universal link /verify-email/:token', () => {
      expect(parseDeepLink('https://coffeeshop.chat/verify-email/abc123')).toEqual({
        type: 'verify',
        token: 'abc123',
      });
    });
    it('parses the www subdomain', () => {
      expect(parseDeepLink('https://www.coffeeshop.chat/verify-email/tok')).toEqual({
        type: 'verify',
        token: 'tok',
      });
    });
    it('parses the custom scheme coffeeshop://verify-email/:token', () => {
      expect(parseDeepLink('coffeeshop://verify-email/zzz')).toEqual({
        type: 'verify',
        token: 'zzz',
      });
    });
    it('still parses the API path /api/users/verify-email/:token', () => {
      expect(parseDeepLink('https://coffeeshop.chat/api/users/verify-email/api-tok')).toEqual({
        type: 'verify',
        token: 'api-tok',
      });
    });
    it('still parses the query form /verify?token=', () => {
      expect(parseDeepLink('https://coffeeshop.chat/verify?token=qtok')).toEqual({
        type: 'verify',
        token: 'qtok',
      });
    });
  });

  describe('magic-link', () => {
    it('parses path-style /magic-link/:token', () => {
      expect(parseDeepLink('https://coffeeshop.chat/magic-link/ml1')).toEqual({
        type: 'magic-link',
        token: 'ml1',
      });
    });
    it('parses the API path /api/magic-link/:token', () => {
      expect(parseDeepLink('https://coffeeshop.chat/api/magic-link/ml2')).toEqual({
        type: 'magic-link',
        token: 'ml2',
      });
    });
  });

  describe('reset-password (emailed as /reset-password/:token)', () => {
    it('parses path-style /reset-password/:token → password-reset', () => {
      expect(parseDeepLink('https://coffeeshop.chat/reset-password/rp1')).toEqual({
        type: 'password-reset',
        token: 'rp1',
      });
    });
    it('parses the /password-reset/:token alias', () => {
      expect(parseDeepLink('https://coffeeshop.chat/password-reset/rp2')).toEqual({
        type: 'password-reset',
        token: 'rp2',
      });
    });
  });

  describe('non-matches', () => {
    it('returns null for an unknown path', () => {
      expect(parseDeepLink('https://coffeeshop.chat/feed')).toEqual({type: null, token: null});
    });
    it('returns null for a foreign host', () => {
      expect(parseDeepLink('https://evil.example.com/verify-email/x')).toEqual({type: null, token: null});
    });
    it('returns null token when none is present', () => {
      expect(parseDeepLink('coffeeshop://verify-email')).toEqual({type: 'verify', token: null});
    });
  });
});
