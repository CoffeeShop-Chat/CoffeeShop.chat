import { ADMIN_PANEL_PATH_META, isAdminPanelPath } from "@shared/adminPanelPath";

/**
 * The admin panel's address, as the server stated it in this page — or null.
 * The server adds the tag only to the page served at that address, so on every
 * other page this is null and the app has no admin routes at all.
 */
export function readAdminPanelPath(doc: Document = document): string | null {
  const value = doc
    .querySelector(`meta[name="${ADMIN_PANEL_PATH_META}"]`)
    ?.getAttribute("content");
  return value && isAdminPanelPath(value) ? value : null;
}

let cached: string | null | undefined;

/** `readAdminPanelPath()` read once per page load (the tag never changes after load). */
export function adminPanelBase(): string | null {
  if (cached === undefined) {
    cached = readAdminPanelPath();
  }
  return cached;
}

/**
 * An address under the admin panel, e.g. `adminPanelUrl("/login")`. Admin pages
 * only render when a base exists; without one this answers the home page.
 */
export function adminPanelUrl(sub: string = "", base: string | null = adminPanelBase()): string {
  return base ? `${base}${sub}` : "/";
}
