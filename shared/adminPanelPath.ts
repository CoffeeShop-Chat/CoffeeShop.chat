// The admin panel's address is a server setting (ADMIN_PANEL_PATH), not a
// constant: the client learns it only from a <meta> tag the server adds to the
// page served AT that address. This file holds what both sides must agree on.
// It deliberately contains no operator-chosen value — it is bundled into the
// client, which every visitor downloads.

/** Used when ADMIN_PANEL_PATH is unset or not valid. */
export const DEFAULT_ADMIN_PANEL_PATH = '/admin';

/** Name of the <meta> tag that carries the address on admin pages. */
export const ADMIN_PANEL_PATH_META = 'admin-panel-path';

// One path segment: letters, digits, "-" and "_", at most 64 characters.
// Nothing here needs escaping in HTML, a URL or a route pattern.
const SEGMENT = /^\/[A-Za-z0-9_-]{1,64}$/;

/** True when `value` is exactly one plain path segment with a leading slash. */
export function isAdminPanelPath(value: string): boolean {
  return SEGMENT.test(value);
}
