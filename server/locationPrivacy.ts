// Server-side location grid-snapping. Quantizes coordinates to the center of a
// fixed grid cell BEFORE any distance is computed or returned, so all users in a
// cell are indistinguishable by distance — defeating the distance-sorted
// trilateration documented in USENIX Security 2024 (KU Leuven). ~1.1 km cells.
export const GRID_CELL_DEG = 0.01; // ~1.11 km of latitude

export function snapCoord(coord: number, cell: number = GRID_CELL_DEG): number {
  return Math.round(coord / cell) * cell;
}

/** Great-circle distance in km. */
export function distanceKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const rad = (degrees: number) => degrees * (Math.PI / 180);
  const dLat = rad(lat2 - lat1);
  const dLng = rad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLng / 2) ** 2;
  return EARTH_RADIUS_KM * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

// Clients get one of four broad ranges, never the number: with the number,
// someone who fakes their position from several places could still work out a
// person's neighbourhood.
export type DistanceBand = "under10" | "under50" | "under100" | "over100";

export function distanceBand(km: number | null | undefined): DistanceBand | null {
  if (km == null) return null;
  if (km <= 10) return "under10";
  if (km <= 50) return "under50";
  return km <= 100 ? "under100" : "over100";
}

/** The `distance` field for installed apps that do not know the bands. */
export function bandDistance(band: DistanceBand | null): number | null {
  return band === "under10" ? 10 : band === "under50" ? 50 : band === "under100" ? 100 : null;
}

// Most discovery candidates loaded per request (most recently active first).
// Without a cap the query grew with the number of people online, on every poll.
export const DISCOVERY_CANDIDATE_CAP = 500;

export interface BoundingBox {
  minLat: number;
  maxLat: number;
  // null when the box would wrap the antimeridian or reach a pole: no
  // longitude bound is applied then (the exact distance check still runs).
  minLng: number | null;
  maxLng: number | null;
}

const EARTH_RADIUS_KM = 6371;
// Both ends of the distance are snapped (each by up to half a cell per axis),
// so a true coordinate can sit up to one cell outside a box drawn around the
// snapped circle. Two cells of margin keeps the pre-filter a strict superset.
const SNAP_MARGIN_DEG = 2 * GRID_CELL_DEG;

/**
 * A lat/lng box that contains every point the discovery distance check
 * (haversine on snapped coordinates, `<= radiusKm`) can accept. Used only as a
 * coarse SQL pre-filter that the existing `(latitude, longitude)` B-tree can
 * serve; the exact check stays in JavaScript. Returns null when the radius is
 * so large that no box helps (the "global" 999999 km request).
 */
export function discoveryBoundingBox(lat: number, lng: number, radiusKm: number): BoundingBox | null {
  const angular = radiusKm / EARTH_RADIUS_KM; // radians
  if (!Number.isFinite(angular) || angular >= Math.PI / 2) return null;

  const cLat = snapCoord(lat);
  const cLng = snapCoord(lng);
  const latDelta = (angular * 180) / Math.PI + SNAP_MARGIN_DEG;
  const minLat = cLat - latDelta;
  const maxLat = cLat + latDelta;

  // Widest longitude spread of a spherical cap: asin(sin(d) / cos(lat)).
  const cosLat = Math.cos((cLat * Math.PI) / 180);
  const ratio = Math.sin(angular) / cosLat;
  if (minLat <= -90 || maxLat >= 90 || !(ratio < 1)) {
    return { minLat, maxLat, minLng: null, maxLng: null };
  }
  const lngDelta = (Math.asin(ratio) * 180) / Math.PI + SNAP_MARGIN_DEG;
  const minLng = cLng - lngDelta;
  const maxLng = cLng + lngDelta;
  if (minLng < -180 || maxLng > 180) {
    return { minLat, maxLat, minLng: null, maxLng: null };
  }
  return { minLat, maxLat, minLng, maxLng };
}
