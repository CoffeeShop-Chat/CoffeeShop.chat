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
 */

export interface DeepLinkData {
  type: 'verify' | 'magic-link' | 'password-reset' | null;
  token: string | null;
}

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
 * - Universal Links: https://coffeeshop.chat/verify-email/<token>  ·  /verify?token=xxx
 * - API paths:       https://coffeeshop.chat/api/users/verify-email/<token>
 */
export function parseDeepLink(url: string): DeepLinkData {
  try {
    if (url.startsWith('coffeeshop://')) {
      const [path, query] = url.replace('coffeeshop://', '').split('?');
      return resolvePath(path, parseQueryString(query));
    }

    // Universal Links / App Links. Parse with string ops (not `new URL`) so we
    // don't depend on the URL polyfill being loaded and stay fully typed.
    const host = ['https://www.coffeeshop.chat', 'https://coffeeshop.chat'].find(h =>
      url.startsWith(h),
    );
    if (host) {
      const [path, query] = url.slice(host.length).split('?');
      return resolvePath(path, parseQueryString(query));
    }

    return {type: null, token: null};
  } catch (error) {
    console.error('Failed to parse deep link:', error);
    return {type: null, token: null};
  }
}
