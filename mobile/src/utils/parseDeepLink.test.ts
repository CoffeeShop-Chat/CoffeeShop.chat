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
    it('returns null for an unknown path on any host', () => {
      expect(parseDeepLink('https://evil.example.com/feed')).toEqual({type: null, token: null});
    });
    it('returns null token when none is present', () => {
      expect(parseDeepLink('coffeeshop://verify-email')).toEqual({type: 'verify', token: null});
    });
  });

  describe('links belong to one server', () => {
    const OTHER = 'https://chat.example.org';

    it("accepts the active server's links, whichever server that is", () => {
      expect(parseDeepLink('https://chat.example.org/magic-link/t1', OTHER)).toEqual({
        type: 'magic-link',
        token: 't1',
      });
      expect(parseDeepLink('https://www.chat.example.org/verify-email/t2', OTHER)).toEqual({
        type: 'verify',
        token: 't2',
      });
      expect(parseDeepLink('https://chat.example.org:8443/reset-password/t3', 'https://chat.example.org:8443')).toEqual({
        type: 'password-reset',
        token: 't3',
      });
    });

    it("NEVER hands over a token from a link for a different server", () => {
      // The official server's login link, opened while the app is on another server.
      expect(parseDeepLink('https://coffeeshop.chat/magic-link/SECRET', OTHER)).toEqual({
        type: 'other-server',
        token: null,
        host: 'coffeeshop.chat',
      });
      // And the other way round.
      expect(parseDeepLink('https://chat.example.org/magic-link/SECRET')).toEqual({
        type: 'other-server',
        token: null,
        host: 'chat.example.org',
      });
    });

    it('is not fooled by a host that merely starts with the active one', () => {
      expect(parseDeepLink('https://coffeeshop.chat.evil.example/magic-link/SECRET')).toEqual({
        type: 'other-server',
        token: null,
        host: 'coffeeshop.chat.evil.example',
      });
    });

    it('custom-scheme links carry no host and are for the active server', () => {
      expect(parseDeepLink('coffeeshop://magic-link/t4', OTHER)).toEqual({type: 'magic-link', token: 't4'});
    });
  });

  describe('share links to a server', () => {
    it('carry the address as written, to be checked by the Choose a server screen', () => {
      expect(parseDeepLink('coffeeshop://server/chat.example.org')).toEqual({
        type: 'server',
        token: null,
        address: 'chat.example.org',
      });
      expect(parseDeepLink('coffeeshop://server/chat.example.org:8443/')).toEqual({
        type: 'server',
        token: null,
        address: 'chat.example.org:8443',
      });
      expect(parseDeepLink('coffeeshop://server/http://10.0.2.2:5001')).toEqual({
        type: 'server',
        token: null,
        address: 'http://10.0.2.2:5001',
      });
    });
    it('mean the same whichever server is active', () => {
      expect(parseDeepLink('coffeeshop://server/chat.example.org', 'https://third.example.org')).toEqual({
        type: 'server',
        token: null,
        address: 'chat.example.org',
      });
    });
    it('are ignored when they name no server', () => {
      expect(parseDeepLink('coffeeshop://server/')).toEqual({type: null, token: null});
      expect(parseDeepLink('coffeeshop://server')).toEqual({type: null, token: null});
    });
  });
});
