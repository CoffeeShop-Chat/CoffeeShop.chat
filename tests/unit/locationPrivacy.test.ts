import { describe, it, expect } from "vitest";
import { snapCoord, GRID_CELL_DEG } from "../../server/locationPrivacy";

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
