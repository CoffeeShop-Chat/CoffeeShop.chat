const mockGet = jest.fn().mockResolvedValue({});
jest.mock('@services/apiClient', () => ({
  __esModule: true,
  default: {
    get: (...args: unknown[]) => mockGet(...args),
  },
}));

import {
  handleMagicLinkLogin,
  handleEmailVerification,
  parseDeepLink,
} from './deepLinkHandler';

beforeEach(() => {
  mockGet.mockClear().mockResolvedValue({});
});

describe('handleMagicLinkLogin', () => {
  it('GETs the server consume route /api/auth/magic-link/:token', async () => {
    mockGet.mockResolvedValueOnce({user: {id: 'u1'}});
    const res = await handleMagicLinkLogin('tok123');
    // The session cookie is set httpOnly by the server response and persisted by
    // apiClient (storeCookiesFromResponse runs on every request), so the caller
    // only needs the returned user to land the logged-in state.
    expect(mockGet).toHaveBeenCalledWith('/api/auth/magic-link/tok123');
    expect(res).toEqual({
      success: true,
      user: {id: 'u1'},
      message: 'Logged in successfully!',
    });
  });

  it('returns success:false with the server message when consume fails', async () => {
    mockGet.mockRejectedValueOnce(new Error('Invalid or expired magic link.'));
    const res = await handleMagicLinkLogin('bad');
    expect(res.success).toBe(false);
    expect(res.message).toBe('Invalid or expired magic link.');
  });
});

describe('magic-link deep link → consume flow (both URL forms)', () => {
  it.each([
    ['custom scheme', 'coffeeshop://magic-link/AbC123'],
    ['https App Link', 'https://coffeeshop.chat/magic-link/AbC123'],
  ])(
    '%s parses to a magic-link token and consumes it at /api/auth/magic-link/:token',
    async (_label, url) => {
      const data = parseDeepLink(url);
      expect(data).toEqual({type: 'magic-link', token: 'AbC123'});
      await handleMagicLinkLogin(data.token!);
      expect(mockGet).toHaveBeenCalledWith('/api/auth/magic-link/AbC123');
    },
  );
});

describe('handleEmailVerification (sibling path unchanged)', () => {
  it('GETs /api/users/verify-email/:token', async () => {
    await handleEmailVerification('vtok');
    expect(mockGet).toHaveBeenCalledWith('/api/users/verify-email/vtok');
  });
});
