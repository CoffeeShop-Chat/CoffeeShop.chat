/**
 * Pure deep-link URL parsing — no React Native / native imports, so it can be
 * unit-tested directly. `deepLinkHandler` re-exports these.
 *
 * Recognizes the link shapes the server actually emits (see server/emailService.ts):
 *   - verify-email:    `${APP_URL}/verify-email/:token`
 *   - magic-link:      `${APP_URL}/magic-link/:token`
 *   - reset-password:  `${APP_URL}/reset-password/:token`
 * plus query-style (`/verify?token=`), API paths (`/api/users/verify-email/:token`,
 * `/api/magic-link/:token`), and the `coffeeshop://` custom scheme.
 *
 * `coffeeshop://server/<host>` is a share link to a server. It carries an
 * address, not a token, and only ever fills in the "Choose a server" screen.
 *
 * An https link is acted on only when it belongs to the ACTIVE server. Its
 * token is a credential for the server that issued it and must never be sent
 * to a different one, so a link for any other host comes back as
 * `other-server` with no token.
 */

export interface DeepLinkData {
  type: 'verify' | 'magic-link' | 'password-reset' | 'other-server' | 'server' | null;
  token: string | null;
  /** Only for `other-server`: the host the link belongs to. */
  host?: string;
  /** Only for `server`: the address as written in the link, not yet checked. */
  address?: string;
}

// Used when the caller does not say which server is active (tests, old callers).
const OFFICIAL_SERVER = 'https://coffeeshop.chat';
const SERVER_LINK_PREFIX = 'coffeeshop://server/';

// First path segment (slug) → deep-link type. Covers both the emailed slugs and
// the web-route aliases so either form resolves.
const SLUG_TO_TYPE: Record<string, DeepLinkData['type']> = {
  verify: 'verify',
  'verify-email': 'verify',
  'magic-link': 'magic-link',
  'reset-password': 'password-reset',
  'password-reset': 'password-reset',
};

function parseQueryString(query: string | undefined): Record<string, string> {
  const params: Record<string, string> = {};
  if (query) {
    query.split('&').forEach(param => {
      const [key, value] = param.split('=');
      if (key && value) {
        params[key] = decodeURIComponent(value);
      }
    });
  }
  return params;
}

/**
 * Resolve a path (+ query params) to DeepLinkData. Normalizes a leading
 * `/api/` or `/api/users/` prefix, then matches the first segment; the token is
 * taken from the next path segment, falling back to a `?token=` query param.
 */
function resolvePath(rawPath: string, params: Record<string, string>): DeepLinkData {
  const norm = rawPath.replace(/^\/+/, '').replace(/^api\/(users\/)?/, '');
  const segments = norm.split('/').filter(Boolean);
  const slug = segments[0] ?? '';
  const type = SLUG_TO_TYPE[slug] ?? null;
  if (!type) return {type: null, token: null};
  const token = segments[1] ?? params.token ?? null;
  return {type, token};
}

/**
 * Parse a deep link URL into {type, token}. Handles:
 * - Custom scheme:   coffeeshop://verify-email/<token>  ·  coffeeshop://verify?token=xxx
 * - Share link:      coffeeshop://server/<host>
 * - Universal Links: https://<active server>/verify-email/<token>  ·  /verify?token=xxx
 * - API paths:       https://<active server>/api/users/verify-email/<token>
 *
 * `activeServer` is the server the app is talking to (`https://host[:port]`);
 * its `www.` alias is accepted too.
 */
export function parseDeepLink(url: string, activeServer: string = OFFICIAL_SERVER): DeepLinkData {
  try {
    if (url.startsWith(SERVER_LINK_PREFIX)) {
      const address = url.slice(SERVER_LINK_PREFIX.length).split('?')[0].replace(/\/+$/, '');
      return address ? {type: 'server', token: null, address} : {type: null, token: null};
    }
    if (url.startsWith('coffeeshop://')) {
      const [path, query] = url.replace('coffeeshop://', '').split('?');
      return resolvePath(path, parseQueryString(query));
    }

    // Universal Links / App Links. Parse with string ops (not `new URL`) so we
    // don't depend on the URL polyfill being loaded and stay fully typed.
    const link = /^https:\/\/([^/?#]+)([^?#]*)(?:\?([^#]*))?/i.exec(url);
    if (!link) {
      return {type: null, token: null};
    }
    const data = resolvePath(link[2], parseQueryString(link[3]));
    if (!data.type) {
      return data;
    }
    const linkHost = link[1].toLowerCase();
    const activeHost = activeServer.replace(/^https?:\/\//, '').toLowerCase();
    if (linkHost === activeHost || linkHost === `www.${activeHost}`) {
      return data;
    }
    return {type: 'other-server', token: null, host: linkHost};
  } catch (error) {
    console.error('Failed to parse deep link:', error);
    return {type: null, token: null};
  }
}
