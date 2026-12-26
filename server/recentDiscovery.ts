import type { User } from "@shared/schema";
import { discoveryBoundingBox, DISCOVERY_CANDIDATE_CAP } from "./locationPrivacy";

export type CandidateRow = {
  id: string;
  latitude: number | null;
  longitude: number | null;
  is_registered: boolean | null;
  interests: string[];
  created_ms: number | null;
};

export type RecentRow = CandidateRow & {
  city: string | null;
  country: string | null;
  active_ms: number;
};

export type ViewerLocation = Pick<User, "city" | "country" | "district" | "latitude" | "longitude">;
// A three-city arrival wave includes GPS-only accounts. A 1,000-row
// window often lacks 500 manual candidates for even the busiest city.
// Keep the per-source limit and fall back to SQL for sparse locations.
export const WINDOW_SIZE = 8 * DISCOVERY_CANDIDATE_CAP;
const TTL_MS = 1000;

// A single bounded, most-recent-first snapshot for a busy process. No sessions,
// names, rendered profiles, blocks, permissions or viewer-specific rankings.
// New activity can take one second to affect ordering. Reject failed loads;
// an invalidated in-flight read never replaces a newer snapshot.
export class RecentDiscovery {
  constructor(private readonly ttlMs = TTL_MS) {}

  private current?: { until: number; rows: Promise<RecentRow[]> };

  private expiry?: ReturnType<typeof setTimeout>;

  invalidate() {
    clearTimeout(this.expiry);
    this.expiry = undefined;
    this.current = undefined;
  }

  async get(load: () => Promise<RecentRow[]>, now = Date.now()): Promise<RecentRow[]> {
    if (this.current && this.current.until > now) return this.current.rows;
    const entry = { until: now + this.ttlMs, rows: load() };
    this.invalidate();
    this.current = entry;
    this.expiry = setTimeout(() => {
      if (this.current === entry) this.invalidate();
    }, this.ttlMs);
    this.expiry.unref();
    try {
      return await entry.rows;
    } catch (err) {
      if (this.current === entry) this.invalidate();
      throw err;
    }
  }
}

// Return null when the window cannot prove it contains the full result.
// Each source must independently reach its SQL limit before truncation.
// Apply the exact snapped radius later, after the bounding-box cap, as in SQL.
export function windowCandidates(rows: RecentRow[], viewer: ViewerLocation, radiusKm: number, now = Date.now()) {
  const { city, country, district, latitude, longitude } = viewer;
  const byCity = !!(city && country);
  if (!byCity && district) return null; // legacy uncapped source
  const byGps = latitude != null && longitude != null;
  const box = byGps ? discoveryBoundingBox(latitude, longitude, radiusKm) : null;
  const cap = DISCOVERY_CANDIDATE_CAP;
  let localCount = byCity || !byGps ? 0 : cap;
  let gpsCount = byGps ? 0 : cap;
  const result: (CandidateRow & { gps: boolean; local: boolean })[] = [];
  for (const row of rows) {
    if (row.active_ms <= now - 3600000) break;
    const local = localCount < cap && (byCity
      ? row.city === city && row.country === country
      : row.latitude == null && row.longitude == null && row.city == null && row.country == null);
    const gps = gpsCount < cap && row.latitude != null && row.longitude != null &&
      (!box || (row.latitude >= box.minLat && row.latitude <= box.maxLat &&
        (box.minLng == null || row.longitude >= box.minLng) &&
        (box.maxLng == null || row.longitude <= box.maxLng)));
    if (local) localCount++;
    if (gps) gpsCount++;
    if (local || gps) result.push({ ...row, local, gps });
    if (localCount === cap && gpsCount === cap) return result;
  }
  return rows.length < WINDOW_SIZE ? result : null;
}
