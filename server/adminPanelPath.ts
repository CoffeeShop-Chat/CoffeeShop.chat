import { parse as parseHtml } from 'node-html-parser';
import {
  ADMIN_PANEL_PATH_META,
  DEFAULT_ADMIN_PANEL_PATH,
  isAdminPanelPath,
} from '../shared/adminPanelPath';

// First path segments the server already answers itself. An admin panel placed
// on one of them could never be reached.
const RESERVED = new Set(['/api', '/ws', '/assets']);

function readAdminPanelPath(raw: string | undefined): string | null {
  const trimmed = (raw ?? '').trim().replace(/\/+$/, '');
  if (trimmed === '') {
    return null;
  }
  const value = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  return isAdminPanelPath(value) && !RESERVED.has(value.toLowerCase()) ? value : null;
}

/**
 * The admin panel's base address (ADMIN_PANEL_PATH). Only one plain path
 * segment is accepted; anything else keeps the default, so a typo can neither
 * hide the panel nor put it somewhere unreachable.
 */
export function adminPanelPath(raw: string | undefined = process.env.ADMIN_PANEL_PATH): string {
  return readAdminPanelPath(raw) ?? DEFAULT_ADMIN_PANEL_PATH;
}

/**
 * One line for the startup log. A custom address is never printed: it is the
 * one thing this setting exists to keep out of shared places.
 */
export function adminPanelStartupLine(raw: string | undefined = process.env.ADMIN_PANEL_PATH): string {
  const set = (raw ?? '').trim() !== '';
  if (!set) {
    return `Admin panel: default address ${DEFAULT_ADMIN_PANEL_PATH}`;
  }
  return readAdminPanelPath(raw) === null
    ? `Admin panel: ADMIN_PANEL_PATH is not one plain path segment and was IGNORED — using ${DEFAULT_ADMIN_PANEL_PATH}`
    : 'Admin panel: custom address set (ADMIN_PANEL_PATH)';
}

/** True when a request URL is the panel address or anything under it. */
export function isAdminPanelRequest(url: string, base: string = adminPanelPath()): boolean {
  const pathname = url.split(/[?#]/, 1)[0];
  return pathname === base || pathname.startsWith(`${base}/`);
}

/**
 * The page as served at the panel address: it carries the address for the
 * client router and asks search engines not to index it. Every other address
 * gets the page unchanged, so the address cannot be read from it.
 */
export function withAdminPanelPath(html: string, base: string = adminPanelPath()): string {
  const root = parseHtml(html);
  const head = root.querySelector('head');
  if (!head) {
    return html;
  }
  root.querySelectorAll('meta[name="robots"]').forEach((meta) => meta.remove());
  head.appendChild(parseHtml('<meta name="robots" content="noindex, nofollow">'));
  head.appendChild(parseHtml(`<meta name="${ADMIN_PANEL_PATH_META}" content="${base}">`));
  return root.toString();
}
