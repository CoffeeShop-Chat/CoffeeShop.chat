/**
 * Notices that the server now serves a newer build of this page than the one
 * running in this tab (server/appBuild.ts sends `X-App-Build` on API replies).
 * Used by the admin pages: an admin tab left open across a deploy otherwise
 * keeps the old sign-in, which cannot finish a newer server's sign-in.
 */

export function isNewerBuild(serverBuild: string | null, loadedBuild: string | null): boolean {
  return !!serverBuild && !!loadedBuild && serverBuild !== loadedBuild;
}

/** The main script this tab is running, as the server names it. */
function loadedBuild(): string | null {
  if (typeof document === "undefined") return null;
  return document.querySelector('script[type="module"][src]')?.getAttribute("src") ?? null;
}

const RELOADED_KEY = "app-build-reloaded-for";

/**
 * Reloads the page when `res` says a newer build is being served. Returns true
 * when it is reloading (the caller should stop). Reloads at most once per new
 * build, so a mismatch that a reload cannot cure never becomes a loop.
 */
export function reloadIfUpdated(res: Response): boolean {
  const serverBuild = res.headers.get("X-App-Build");
  if (!isNewerBuild(serverBuild, loadedBuild())) return false;
  try {
    if (sessionStorage.getItem(RELOADED_KEY) === serverBuild) return false;
    sessionStorage.setItem(RELOADED_KEY, serverBuild!);
  } catch {
    // No storage (private window, blocked): still reload once for this tab's life.
  }
  window.location.reload();
  return true;
}
