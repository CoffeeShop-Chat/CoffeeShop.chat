import {
  addressProblemMessage,
  checkProblemMessage,
  otherServerWarning,
  FEATURE_UNAVAILABLE,
  FEATURE_WORKS,
  SECURE_ONLY_HINT,
  SHARE_LINK_HINT,
  TOO_NEW_MESSAGE,
  pushAllowed,
  attestationAllowed,
  serverFeatureLines,
  OPEN_SOURCE_LINE,
  sourceCodeRow,
} from './serverCopy';

const info = (features: {pushProjectId?: string | null; beanEarning?: boolean} = {}) => ({
  software: 'coffeeshop' as const,
  apiVersion: 1,
  name: 'Riverside Café',
  operator: {name: null, contact: null},
  join: {rule: 'open' as const, venueName: null, radiusMeters: null},
  features: {pushProjectId: null, beanEarning: false, voiceNotes: false, ...features},
  links: {terms: '/TOS.md', privacy: '/PRIVACY.md', childSafety: '/CHILD-SAFETY.md', source: null},
});

// Wording follows the design canvas "Choose a server — mobile screens" (artboards 2–4).
describe('messages', () => {
  it('address problems', () => {
    expect(addressProblemMessage('empty')).toBe('Enter the address of the server.');
    expect(addressProblemMessage('insecure')).toBe('Only secure (https) addresses work.');
    expect(SECURE_ONLY_HINT).toBe('Only secure (https) addresses work.');
    expect(addressProblemMessage('invalid')).toBe(
      "That doesn't look like a server address. Enter it like chat.example.org.",
    );
  });
  it('check problems', () => {
    expect(checkProblemMessage('not_a_server')).toBe(
      'No CoffeeShop server answered at this address. Check the spelling, or ask the people who run it.',
    );
    expect(checkProblemMessage('unreachable')).toBe(
      "Couldn't reach that address. Check your connection and try again.",
    );
    expect(TOO_NEW_MESSAGE).toBe('This server needs a newer version of the app. Update the app to join it.');
  });
  it('the share-link hint', () => {
    expect(SHARE_LINK_HINT).toBe('Got a share link from a community? Tap it and the address is filled in for you.');
  });
  it('the warning names the server this app ships with', () => {
    expect(otherServerWarning('coffeeshop.chat')).toBe(
      'This server is run by someone else. It has its own rules, moderators and privacy policy. ' +
        'coffeeshop.chat cannot see or act on anything that happens there.',
    );
  });
});

describe('pushAllowed', () => {
  it('the default server: yes, as before', () => {
    expect(pushAllowed(true, null, null)).toBe(true);
  });
  it("another server: only when it sends through the app's own Firebase project", () => {
    expect(pushAllowed(false, info({pushProjectId: 'app-project'}), 'app-project')).toBe(true);
    expect(pushAllowed(false, info({pushProjectId: 'their-project'}), 'app-project')).toBe(false);
    expect(pushAllowed(false, info({pushProjectId: null}), 'app-project')).toBe(false);
  });
  it('anything unknown means no', () => {
    expect(pushAllowed(false, null, 'app-project')).toBe(false);
    expect(pushAllowed(false, info({pushProjectId: 'app-project'}), null)).toBe(false);
    expect(pushAllowed(false, info({pushProjectId: null}), null)).toBe(false);
  });
});

describe('attestationAllowed', () => {
  it('the default server: yes, as before', () => {
    expect(attestationAllowed(true, null)).toBe(true);
  });
  it('another server: only when it says Bean earning is on', () => {
    expect(attestationAllowed(false, info({beanEarning: true}))).toBe(true);
    expect(attestationAllowed(false, info({beanEarning: false}))).toBe(false);
    expect(attestationAllowed(false, null)).toBe(false);
  });
});

describe('serverFeatureLines', () => {
  const shown = (lines: ReturnType<typeof serverFeatureLines>) =>
    lines.map(l => `${l.works ? FEATURE_WORKS : FEATURE_UNAVAILABLE} ${l.text}`);

  it('the two prefixes', () => {
    expect(FEATURE_WORKS).toBe('Works:');
    expect(FEATURE_UNAVAILABLE).toBe('Not available:');
  });
  it('a typical other server: the three lines on the canvas', () => {
    expect(shown(serverFeatureLines(false, info(), 'app-project'))).toEqual([
      'Works: chat, feed, duels and friends',
      'Not available: push notifications. You see new messages when you open the app.',
      'Not available: earning Beans',
    ]);
  });
  it('another server that does support push and Beans says so', () => {
    const lines = serverFeatureLines(false, info({pushProjectId: 'app-project', beanEarning: true}), 'app-project');
    expect(shown(lines)).toEqual([
      'Works: chat, feed, duels and friends',
      'Works: push notifications',
      'Works: earning Beans',
    ]);
    expect(lines.map(l => l.key)).toEqual(['core', 'push', 'beans']);
  });
  it('the default server: everything works', () => {
    expect(serverFeatureLines(true, null, 'app-project').every(l => l.works)).toBe(true);
  });
});

// Settings shows where the server's source code is. The row is never hidden
// for a server that gives no link: that is the case a visitor should see.
describe('sourceCodeRow', () => {
  const withSource = (source: string | null) =>
    ({links: {terms: '/TOS.md', privacy: '/PRIVACY.md', childSafety: '/CHILD-SAFETY.md', source}}) as any;

  it('names the licence and the host, and gives the address to open', () => {
    expect(sourceCodeRow(withSource('https://github.com/CoffeeShop-Chat/CoffeeShop.chat'))).toEqual({
      subtitle: 'AGPL-3.0 · github.com',
      url: 'https://github.com/CoffeeShop-Chat/CoffeeShop.chat',
    });
  });

  it('says so when the server gives no link, with nothing to open', () => {
    expect(sourceCodeRow(withSource(null))).toEqual({subtitle: 'Not provided by this server', url: null});
    expect(sourceCodeRow(withSource('http://insecure.example/x'))).toEqual({
      subtitle: 'Not provided by this server',
      url: null,
    });
  });

  it('is nothing at all while the server has not been asked or could not be reached', () => {
    expect(sourceCodeRow(null)).toBeNull();
  });

  it('keeps the welcome line to a plain statement', () => {
    expect(OPEN_SOURCE_LINE).toBe('open source · AGPL-3.0');
  });
});

