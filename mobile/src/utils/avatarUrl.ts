import {getActiveServer} from '@services/serverStore';

/**
 * The server persists avatarUrl as a RELATIVE svg-proxy path
 * (`/api/avatars/<userId>/<style>/<seed>` — see shared/avatarUtils.ts). RN's
 * Image can neither resolve a host-less URI nor decode SVG, so we absolutize
 * against the active server and ask the proxy for its PNG variant (same style+seed
 * → same avatar identity as web).
 */
export function resolveAvatarUrl(avatarUrl?: string | null): string | null {
  if (!avatarUrl) {
    return null;
  }
  if (/^https?:\/\//.test(avatarUrl)) {
    return avatarUrl;
  }
  if (avatarUrl.startsWith('/api/avatars/')) {
    return `${getActiveServer()}${avatarUrl}?format=png`;
  }
  return null;
}
