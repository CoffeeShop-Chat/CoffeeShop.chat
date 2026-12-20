import { lazy, type ComponentType } from "react";

/**
 * Code-split sections are loaded on first use. A tab opened before a deploy
 * still runs the old build, whose section files the new build has replaced,
 * so loading one fails and the app fell into its error screen (2026-12-17).
 * On such a failure, reload the page once to pick up the new build. A second
 * failure within RELOAD_GUARD_MS is a real error and is shown as one.
 */
const GUARD_KEY = "coffeeshop:chunk-reload-at";
export const RELOAD_GUARD_MS = 60_000;

interface Deps {
  storage: Pick<Storage, "getItem" | "setItem">;
  reload: () => void;
  now: () => number;
}

export async function loadWithReload<T>(load: () => Promise<T>, deps: Deps): Promise<T> {
  try {
    return await load();
  } catch (error) {
    const last = Number(deps.storage.getItem(GUARD_KEY) ?? 0);
    if (!last || deps.now() - last > RELOAD_GUARD_MS) {
      deps.storage.setItem(GUARD_KEY, String(deps.now()));
      deps.reload();
      return new Promise<T>(() => {}); // the page is going away
    }
    throw error;
  }
}

/** React.lazy that reloads once on a stale-build load failure. */
export function lazyWithReload<T extends ComponentType<any>>(load: () => Promise<{ default: T }>) {
  return lazy(() =>
    loadWithReload(load, {
      storage: window.sessionStorage,
      reload: () => window.location.reload(),
      now: () => Date.now(),
    }),
  );
}
