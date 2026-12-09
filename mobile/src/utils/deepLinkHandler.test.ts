const mockGet = jest.fn().mockResolvedValue({});
jest.mock('@services/apiClient', () => ({
  __esModule: true,
  default: {
    get: (...args: unknown[]) => mockGet(...args),
  },
}));

import {Linking} from 'react-native';
import {
  handleMagicLinkLogin,
  handleEmailVerification,
  parseDeepLink,
  setupDeepLinkListener,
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

describe('setupDeepLinkListener', () => {
  it('acts on the link that launched the app once per app run, however often it is set up', async () => {
    const getInitialURL = jest.spyOn(Linking, 'getInitialURL').mockResolvedValue('coffeeshop://magic-link/AbC123');
    const addEventListener = jest
      .spyOn(Linking, 'addEventListener')
      .mockReturnValue({remove: jest.fn()} as unknown as ReturnType<typeof Linking.addEventListener>);
    const settle = async () => {
      for (let i = 0; i < 3; i++) {
        await Promise.resolve();
      }
    };
    try {
      const first = jest.fn();
      const stopFirst = setupDeepLinkListener(first);
      await settle();
      expect(first).toHaveBeenCalledWith({type: 'magic-link', token: 'AbC123'});

      // The navigator is mounted again (a switch of server): same launch link, no second run.
      stopFirst();
      const second = jest.fn();
      setupDeepLinkListener(second);
      await settle();
      expect(second).not.toHaveBeenCalled();
      expect(getInitialURL).toHaveBeenCalledTimes(1);

      // Links that arrive while the app is open still reach the newest listener.
      expect(addEventListener).toHaveBeenCalledTimes(2);
      const onUrl = addEventListener.mock.calls[1][1] as (event: {url: string}) => void;
      onUrl({url: 'coffeeshop://verify-email/tok9'});
      expect(second).toHaveBeenCalledWith({type: 'verify', token: 'tok9'});
    } finally {
      getInitialURL.mockRestore();
      addEventListener.mockRestore();
    }
  });
});
