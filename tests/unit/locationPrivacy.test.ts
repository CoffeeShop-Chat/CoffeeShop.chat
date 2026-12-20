import { describe, it, expect } from "vitest";
import {
  snapCoord,
  GRID_CELL_DEG,
  discoveryBoundingBox,
  DISCOVERY_CANDIDATE_CAP,
} from "../../server/locationPrivacy";

// Same haversine as storage.calculateDistance, on snapped coordinates — the
// exact test discovery applies after the SQL pre-filter.
function snappedKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const r = (d: number) => (d * Math.PI) / 180;
  const [a1, o1, a2, o2] = [snapCoord(lat1), snapCoord(lng1), snapCoord(lat2), snapCoord(lng2)];
  const dLat = r(a2 - a1);
  const dLon = r(o2 - o1);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(r(a1)) * Math.cos(r(a2)) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

describe("discoveryBoundingBox", () => {
  it("never excludes a user the exact distance check would include", () => {
    for (const [lat, lng] of [[23.8103, 90.4125], [0, 0], [60.17, 24.94], [-33.87, 151.21], [69.65, 18.96]]) {
      const box = discoveryBoundingBox(lat, lng, 50)!;
      expect(box).not.toBeNull();
      // Sweep a grid well beyond the radius.
      for (let dLat = -0.8; dLat <= 0.8; dLat += 0.013) {
        for (let dLng = -2.2; dLng <= 2.2; dLng += 0.017) {
          const uLat = lat + dLat;
          const uLng = lng + dLng;
          if (snappedKm(lat, lng, uLat, uLng) <= 50) {
            expect(uLat).toBeGreaterThanOrEqual(box.minLat);
            expect(uLat).toBeLessThanOrEqual(box.maxLat);
            expect(box.minLng).not.toBeNull();
            expect(uLng).toBeGreaterThanOrEqual(box.minLng!);
            expect(uLng).toBeLessThanOrEqual(box.maxLng!);
          }
        }
      }
    }
  });

  it("is reasonably tight (about the radius plus a small margin)", () => {
    const box = discoveryBoundingBox(23.8103, 90.4125, 50)!;
    expect(box.maxLat - box.minLat).toBeLessThan(1.0);
    expect(box.maxLng! - box.minLng!).toBeLessThan(1.1);
  });

  it("drops the longitude bound near the poles and across the antimeridian", () => {
    expect(discoveryBoundingBox(89.9, 10, 50)!.minLng).toBeNull();
    expect(discoveryBoundingBox(10, 179.9, 50)!.minLng).toBeNull();
    expect(discoveryBoundingBox(10, -179.9, 50)!.minLng).toBeNull();
  });

  it("returns null when the radius covers the globe", () => {
    expect(discoveryBoundingBox(23.8, 90.4, 999999)).toBeNull();
  });

  it("caps discovery candidates", () => {
    expect(DISCOVERY_CANDIDATE_CAP).toBe(500);
  });
});

describe("snapCoord", () => {
  it("snaps two coordinates in the same ~1km cell to the identical center", () => {
    expect(snapCoord(23.8103)).toBe(snapCoord(23.8112));
  });
  it("coordinates in adjacent cells differ", () => {
    expect(snapCoord(23.805)).not.toBe(snapCoord(23.815));
  });
  it("snaps to a multiple of the cell size", () => {
    const s = snapCoord(90.4125);
    expect(Math.round((s / GRID_CELL_DEG)) * GRID_CELL_DEG).toBeCloseTo(s, 9);
  });
});
