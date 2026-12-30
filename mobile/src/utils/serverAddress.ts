// Server addresses — pure helpers (no native or network imports, so screens and
// tests can use them directly). Types only from @shared/schema: at runtime
// @shared maps to mobile/src/types.
import type {ServerInfo} from '@shared/schema';
import {parsePublicJoinPolicy} from './joinPolicy';

export type AddressProblem = 'empty' | 'insecure' | 'invalid';
export type NormalizedAddress = {ok: true; url: string} | {ok: false; problem: AddressProblem};

const SHARE_LINK_PREFIX = 'coffeeshop://server/';
const HOST_LABEL = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

function validHost(host: string, allowLocal: boolean): boolean {
  if (!host || host.length > 253) {
    return false;
  }
  const ip = IPV4.exec(host);
  if (ip) {
    return ip.slice(1).every(part => Number(part) <= 255);
  }
  if (host === 'localhost') {
    return allowLocal;
  }
  const labels = host.split('.');
  return labels.length >= 2 && labels.every(l => HOST_LABEL.test(l)) && /[a-z]/.test(labels[labels.length - 1]);
}

/**
 * Turn what a person typed (or a share link) into `https://host[:port]`.
 * Accepts `chat.example.org`, `https://chat.example.org/` and
 * `coffeeshop://server/chat.example.org`. `http://` is refused unless
 * `allowHttp` is set (dev builds only, for the emulator host). A path, a
 * query, a user name or anything else that is not just an address is refused.
 */
export function normalizeServerAddress(input: string, options: {allowHttp?: boolean} = {}): NormalizedAddress {
  const allowHttp = options.allowHttp === true;
  const invalid: NormalizedAddress = {ok: false, problem: 'invalid'};
  let rest = input.trim();
  if (!rest) {
    return {ok: false, problem: 'empty'};
  }
  if (rest.toLowerCase().startsWith(SHARE_LINK_PREFIX)) {
    rest = rest.slice(SHARE_LINK_PREFIX.length);
  }
  let scheme = 'https';
  const schemeMatch = /^([a-z][a-z0-9+.-]*):\/\//i.exec(rest);
  if (schemeMatch) {
    scheme = schemeMatch[1].toLowerCase();
    rest = rest.slice(schemeMatch[0].length);
    if (scheme === 'http' && !allowHttp) {
      return {ok: false, problem: 'insecure'};
    }
    if (scheme !== 'http' && scheme !== 'https') {
      return invalid;
    }
  }
  rest = rest.replace(/\/+$/, '').toLowerCase();
  const match = /^([^\s/?#@\\:]+)(?::(\d{1,5}))?$/.exec(rest);
  if (!match || !validHost(match[1], allowHttp)) {
    return invalid;
  }
  let port = match[2] ? Number(match[2]) : null;
  if (port !== null && (port < 1 || port > 65535)) {
    return invalid;
  }
  if (port === (scheme === 'https' ? 443 : 80)) {
    port = null;
  }
  return {ok: true, url: `${scheme}://${match[1]}${port === null ? '' : `:${port}`}`};
}

/** `host[:port]` — what a server is called on screen and in storage keys. */
export const serverHost = (url: string): string => url.replace(/^https?:\/\//, '').replace(/\/+$/, '');

/** AsyncStorage key of the cached signed-in user for one server. */
export const userStorageKey = (url: string): string => `user:${serverHost(url)}`;

/** Keychain service holding the CSRF token for one server. */
export const csrfKeychainService = (url: string): string => `csrf_token:${serverHost(url)}`;

/** `https://host` → `wss://host/ws` (and `http://` → `ws://`, dev only). */
export const webSocketUrl = (url: string): string => `${url.replace(/^http/, 'ws')}/ws`;

const POLICY_PAGES: Record<string, string> = {
  '/TOS.md': '/terms',
  '/PRIVACY.md': '/privacy',
  '/CHILD-SAFETY.md': '/child-safety',
  '/DELETE-ACCOUNT.md': '/delete-account',
  '/legal/archive/index.md': '/legal/archive',
};

/**
 * The page on a server that draws a policy document, for a path that names the
 * document's Markdown FILE. Open the page, never the file: a browser shows the
 * file as raw text whose lines break in odd places on a phone. Any other path
 * is returned as it is. The same pairs as the server's `readablePageFor`.
 */
export function readablePolicyPath(path: string): string {
  if (POLICY_PAGES[path]) {
    return POLICY_PAGES[path];
  }
  const archived = path.match(/^\/legal\/archive\/([A-Za-z0-9][A-Za-z0-9._-]{0,119})\.md$/);
  return archived ? `/legal/archive/${archived[1]}` : path;
}

export type ServerInfoProblem = 'not_a_server' | 'too_new';
export type ParsedServerInfo = {ok: true; info: ServerInfo} | {ok: false; problem: ServerInfoProblem};

const DEFAULT_LINKS = {terms: '/TOS.md', privacy: '/PRIVACY.md', childSafety: '/CHILD-SAFETY.md'};

const asRecord = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
// Text from a server we do not know is cut to the lengths our own server allows.
const text = (v: unknown, max: number): string | null =>
  typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null;
// Only a path on the same server is accepted: a server must not be able to send people elsewhere.
const localPath = (v: unknown, fallback: string): string =>
  typeof v === 'string' && /^\/[^/\\]/.test(v) ? v : fallback;

// The one exception to "local paths only": where the server's source code is
// published, which is on another site by nature. It is shown with its host and
// opened in the browser, never inside the app, so only a plain https address
// with no sign-in part is accepted; anything else means the server gave no link.
const HTTPS_ADDRESS = /^https:\/\/([a-z0-9.-]+\.[a-z]{2,})(:\d{1,5})?(\/[^\s]*)?$/i;
const externalHttps = (v: unknown): string | null =>
  typeof v === 'string' && v.length <= 200 && HTTPS_ADDRESS.test(v) ? v : null;

/**
 * Where a server says its source code is, with the host to show beside the
 * link. Null when it gave none, or when nothing is known about the server.
 */
export function sourceLink(
  info: {links: {source?: string | null}} | null | undefined,
): {url: string; host: string} | null {
  const url = externalHttps(info?.links.source);
  if (!url) return null;
  return {url, host: (HTTPS_ADDRESS.exec(url) as RegExpExecArray)[1].toLowerCase()};
}

/**
 * Validate the body of GET /api/server-info. `not_a_server` for anything that
 * is not a CoffeeShop server; `too_new` when it speaks a newer interface than
 * this app. The version is checked before the rest of the shape, because a
 * newer server may have changed that shape. Optional parts fail closed: a
 * missing feature is off, a missing joining rule reads as "code".
 */
export function parseServerInfo(data: unknown, supportedApiVersion: number): ParsedServerInfo {
  const d = asRecord(data);
  const version = d.apiVersion;
  if (d.software !== 'coffeeshop' || typeof version !== 'number' || !Number.isInteger(version) || version < 1) {
    return {ok: false, problem: 'not_a_server'};
  }
  if (version > supportedApiVersion) {
    return {ok: false, problem: 'too_new'};
  }
  const name = text(d.name, 60);
  if (!name) {
    return {ok: false, problem: 'not_a_server'};
  }
  const operator = asRecord(d.operator);
  const features = asRecord(d.features);
  const links = asRecord(d.links);
  return {
    ok: true,
    info: {
      software: 'coffeeshop',
      apiVersion: version,
      name,
      operator: {name: text(operator.name, 80), contact: text(operator.contact, 200)},
      join: parsePublicJoinPolicy(d.join),
      features: {
        pushProjectId: text(features.pushProjectId, 200),
        beanEarning: features.beanEarning === true,
        voiceNotes: features.voiceNotes === true,
      },
      links: {
        terms: localPath(links.terms, DEFAULT_LINKS.terms),
        privacy: localPath(links.privacy, DEFAULT_LINKS.privacy),
        childSafety: localPath(links.childSafety, DEFAULT_LINKS.childSafety),
        source: externalHttps(links.source),
      },
    },
  };
}
