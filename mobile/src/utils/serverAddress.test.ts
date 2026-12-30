import {
  sourceLink,
  normalizeServerAddress,
  serverHost,
  userStorageKey,
  csrfKeychainService,
  webSocketUrl,
  parseServerInfo,
  readablePolicyPath,
} from './serverAddress';

const url = (input: string, allowHttp = false) => {
  const result = normalizeServerAddress(input, {allowHttp});
  return result.ok ? result.url : result.problem;
};

describe('normalizeServerAddress', () => {
  it('accepts a plain host and assumes https', () => {
    expect(url('chat.example.org')).toBe('https://chat.example.org');
    expect(url('  Chat.Example.ORG  ')).toBe('https://chat.example.org');
    expect(url('192.168.1.20')).toBe('https://192.168.1.20');
  });
  it('accepts an https address, with or without a trailing slash', () => {
    expect(url('https://chat.example.org')).toBe('https://chat.example.org');
    expect(url('https://chat.example.org/')).toBe('https://chat.example.org');
    expect(url('HTTPS://chat.example.org')).toBe('https://chat.example.org');
  });
  it('keeps a port, and drops the default one', () => {
    expect(url('chat.example.org:8443')).toBe('https://chat.example.org:8443');
    expect(url('https://chat.example.org:443')).toBe('https://chat.example.org');
  });
  it('accepts a share link', () => {
    expect(url('coffeeshop://server/chat.example.org')).toBe('https://chat.example.org');
    expect(url('coffeeshop://server/chat.example.org:8443/')).toBe('https://chat.example.org:8443');
  });
  it('REJECTS http:// unless the build allows it (dev builds only)', () => {
    expect(url('http://chat.example.org')).toBe('insecure');
    expect(url('coffeeshop://server/http://10.0.2.2:5001')).toBe('insecure');
    expect(url('http://10.0.2.2:5001', true)).toBe('http://10.0.2.2:5001');
    expect(url('coffeeshop://server/http://10.0.2.2:5001', true)).toBe('http://10.0.2.2:5001');
    expect(url('http://localhost:5001', true)).toBe('http://localhost:5001');
    expect(url('http://example.org:80', true)).toBe('http://example.org');
  });
  it('rejects an empty address', () => {
    expect(url('')).toBe('empty');
    expect(url('   ')).toBe('empty');
  });
  it('rejects junk', () => {
    for (const junk of [
      'not a server',
      'example',
      'localhost',
      'ftp://example.org',
      'example.org/path',
      'https://example.org/a?b=1',
      'user@example.org',
      'example.org:99999',
      'example.org:0',
      '-bad.example.org',
      'example..org',
      '999.1.1.1',
      '1.2.3',
      '[::1]',
      'https://',
      'coffeeshop://server/',
    ]) {
      expect(url(junk)).toBe('invalid');
    }
  });
});

describe('per-server names', () => {
  it('serverHost is host[:port]', () => {
    expect(serverHost('https://coffeeshop.chat')).toBe('coffeeshop.chat');
    expect(serverHost('https://chat.example.org:8443')).toBe('chat.example.org:8443');
    expect(serverHost('http://10.0.2.2:5001')).toBe('10.0.2.2:5001');
  });
  it('storage keys carry the host, so two servers never share an entry', () => {
    expect(userStorageKey('https://coffeeshop.chat')).toBe('user:coffeeshop.chat');
    expect(userStorageKey('https://chat.example.org')).toBe('user:chat.example.org');
    expect(csrfKeychainService('https://coffeeshop.chat')).toBe('csrf_token:coffeeshop.chat');
    expect(csrfKeychainService('https://chat.example.org:8443')).toBe('csrf_token:chat.example.org:8443');
  });
  it('webSocketUrl follows the scheme', () => {
    expect(webSocketUrl('https://coffeeshop.chat')).toBe('wss://coffeeshop.chat/ws');
    expect(webSocketUrl('http://10.0.2.2:5001')).toBe('ws://10.0.2.2:5001/ws');
  });
});

// A script address, assembled so that it is never a literal in this file.
const SCRIPT_ADDRESS = ['java', 'script:alert(1)'].join('');

describe('parseServerInfo', () => {
  const good = {
    software: 'coffeeshop',
    apiVersion: 1,
    name: 'Riverside Café',
    operator: {name: 'Riverside Café Ltd', contact: 'hello@example.org'},
    join: {rule: 'nearby_or_code', venueName: 'Riverside Café', radiusMeters: 500},
    features: {pushProjectId: 'demo-push-project', beanEarning: true, voiceNotes: false},
    links: {
      terms: '/TOS.md',
      privacy: '/PRIVACY.md',
      childSafety: '/CHILD-SAFETY.md',
      source: 'https://github.com/CoffeeShop-Chat/CoffeeShop.chat',
    },
  };

  it('passes a well-formed answer through, dropping unknown keys', () => {
    expect(parseServerInfo(good, 1)).toEqual({ok: true, info: good});
    expect(parseServerInfo({...good, extra: 1}, 1)).toEqual({ok: true, info: good});
  });
  it('anything that is not a CoffeeShop server is not_a_server', () => {
    for (const bad of [
      null,
      undefined,
      'x',
      5,
      [],
      {},
      {...good, software: 'mastodon'},
      {...good, apiVersion: '1'},
      {...good, apiVersion: 0},
      {...good, apiVersion: 1.5},
      {...good, name: ''},
      {...good, name: 7},
    ]) {
      expect(parseServerInfo(bad, 1)).toEqual({ok: false, problem: 'not_a_server'});
    }
  });
  it('a newer interface than this app supports is too_new, whatever else it says', () => {
    expect(parseServerInfo({...good, apiVersion: 2}, 1)).toEqual({ok: false, problem: 'too_new'});
    expect(parseServerInfo({software: 'coffeeshop', apiVersion: 3}, 1)).toEqual({ok: false, problem: 'too_new'});
    expect(parseServerInfo({...good, apiVersion: 2}, 2).ok).toBe(true);
  });
  it('missing optional parts fail closed', () => {
    expect(parseServerInfo({software: 'coffeeshop', apiVersion: 1, name: '  Bare  '}, 1)).toEqual({
      ok: true,
      info: {
        software: 'coffeeshop',
        apiVersion: 1,
        name: 'Bare',
        operator: {name: null, contact: null},
        join: {rule: 'code', venueName: null, radiusMeters: null},
        features: {pushProjectId: null, beanEarning: false, voiceNotes: false},
        links: {terms: '/TOS.md', privacy: '/PRIVACY.md', childSafety: '/CHILD-SAFETY.md', source: null},
      },
    });
  });
  it('does not trust what an unknown server sends', () => {
    const parsed = parseServerInfo(
      {
        ...good,
        name: 'x'.repeat(500),
        operator: {name: 'y'.repeat(500), contact: 5},
        features: {pushProjectId: 5, beanEarning: 'yes', voiceNotes: 1},
        links: {
          terms: 'https://evil.example/tos',
          privacy: '//evil.example/p',
          childSafety: '/ok.md',
          source: SCRIPT_ADDRESS,
        },
      },
      1,
    );
    if (!parsed.ok) {
      throw new Error('expected ok');
    }
    expect(parsed.info.name).toHaveLength(60);
    expect(parsed.info.operator).toEqual({name: 'y'.repeat(80), contact: null});
    expect(parsed.info.features).toEqual({pushProjectId: null, beanEarning: false, voiceNotes: false});
    expect(parsed.info.links).toEqual({
      terms: '/TOS.md',
      privacy: '/PRIVACY.md',
      childSafety: '/ok.md',
      source: null,
    });
  });
});

// The one link a server may send that leaves it: where its source code is.
// It is shown with its host and opened in the browser, so only a plain https
// address is accepted; anything else means "no link".
describe('sourceLink', () => {
  const info = (source: unknown) => {
    const parsed = parseServerInfo(
      {software: 'coffeeshop', apiVersion: 1, name: 'X', links: {source}},
      1,
    );
    if (!parsed.ok) throw new Error('expected ok');
    return parsed.info;
  };

  it('gives the address and the host to show', () => {
    expect(sourceLink(info('https://github.com/CoffeeShop-Chat/CoffeeShop.chat'))).toEqual({
      url: 'https://github.com/CoffeeShop-Chat/CoffeeShop.chat',
      host: 'github.com',
    });
    expect(sourceLink(info('https://git.example.org:8443/cafe'))).toEqual({
      url: 'https://git.example.org:8443/cafe',
      host: 'git.example.org',
    });
  });

  it('is null when the server sends none, or the server info is not known', () => {
    expect(sourceLink(info(null))).toBeNull();
    expect(sourceLink(info(undefined))).toBeNull();
    expect(sourceLink(null)).toBeNull();
  });

  it('is null for anything but a plain https address', () => {
    for (const bad of [
      'http://github.com/x',
      SCRIPT_ADDRESS,
      'https://user:pass@github.com/x',
      'https://evil.example@github.com/x',
      'https://localhost/x',
      '//github.com/x',
      '/TOS.md',
      42,
      `https://github.com/${'a'.repeat(300)}`,
    ]) {
      expect(sourceLink(info(bad))).toBeNull();
    }
  });
});

// The policy documents are Markdown FILES (/TOS.md …), which the app fetches
// and draws. A person must never be sent to a file: a browser shows it as raw
// text whose lines break in odd places on a phone (found by the founder on an
// iPhone, 2026-12-30). Each file has a page on the same server that draws it.
describe('readablePolicyPath', () => {
  it('turns each policy file into the page that draws it', () => {
    expect(readablePolicyPath('/TOS.md')).toBe('/terms');
    expect(readablePolicyPath('/PRIVACY.md')).toBe('/privacy');
    expect(readablePolicyPath('/CHILD-SAFETY.md')).toBe('/child-safety');
    expect(readablePolicyPath('/DELETE-ACCOUNT.md')).toBe('/delete-account');
  });
  it('does the same for the archive and its versions', () => {
    expect(readablePolicyPath('/legal/archive/index.md')).toBe('/legal/archive');
    expect(readablePolicyPath('/legal/archive/TOS-beta-1.3_2026-12-31.md')).toBe('/legal/archive/TOS-beta-1.3_2026-12-31');
  });
  it('leaves every other path as it is', () => {
    for (const path of ['/terms', '/about', '/notes.md', '/legal/archive', '/legal/archive/a/b.md', '/legal/archive/.md', '/tos.md']) {
      expect(readablePolicyPath(path)).toBe(path);
    }
  });
});

