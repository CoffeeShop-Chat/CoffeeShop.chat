/**
 * Remembers which ad (if any) brought this visit, so a later invite request can
 * be credited to it. Reads the standard utm_* tags from the landing URL once,
 * at app start, before any navigation can drop the query string.
 *
 * Kept in sessionStorage only (gone when the tab closes), never sent to our
 * server, and limited to short tag-like values so nothing personal rides along.
 */

export interface AdAttribution {
  utm_source?: string;
  utm_medium?: string;
  utm_campaign?: string;
  utm_content?: string;
  /** True when the visit came from a Meta (Facebook/Instagram) ad click. */
  from_meta?: boolean;
}

const STORAGE_KEY = 'csc_ad_attribution';
const UTM_KEYS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content'] as const;
const META_SOURCES = new Set(['facebook', 'fb', 'instagram', 'ig', 'meta']);

/** Tag values are short identifiers (e.g. "A", "bish-shobdo_c"); anything else is dropped. */
export function cleanTagValue(raw: string | null): string | undefined {
  if (!raw) return undefined;
  const value = raw.trim().toLowerCase();
  return /^[a-z0-9._-]{1,64}$/.test(value) ? value : undefined;
}

/** Pure parse of a query string; exported for tests. Returns null when nothing ad-related is present. */
export function parseAdAttribution(search: string): AdAttribution | null {
  const params = new URLSearchParams(search);
  const result: AdAttribution = {};
  for (const key of UTM_KEYS) {
    const value = cleanTagValue(params.get(key));
    if (value) result[key] = value;
  }
  const fromMeta = params.has('fbclid') || (result.utm_source !== undefined && META_SOURCES.has(result.utm_source));
  if (fromMeta) result.from_meta = true;
  return Object.keys(result).length > 0 ? result : null;
}

/** Call once at startup. A new tagged landing replaces an older one (last ad clicked wins). */
export function captureAdAttribution(): void {
  if (typeof window === 'undefined') return;
  const found = parseAdAttribution(window.location.search);
  if (!found) return;
  try {
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(found));
  } catch {
    // Storage can be blocked (private mode, in-app browsers); attribution is best-effort.
  }
}

export function getAdAttribution(): AdAttribution {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    // Re-validate what comes back out of storage rather than trusting it.
    const stored = JSON.parse(raw) as Record<string, unknown>;
    const result: AdAttribution = {};
    for (const key of UTM_KEYS) {
      const value = typeof stored[key] === 'string' ? cleanTagValue(stored[key] as string) : undefined;
      if (value) result[key] = value;
    }
    if (stored.from_meta === true) result.from_meta = true;
    return result;
  } catch {
    return {};
  }
}
