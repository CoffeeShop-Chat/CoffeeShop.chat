// Server-side location grid-snapping. Quantizes coordinates to the center of a
// fixed grid cell BEFORE any distance is computed or returned, so all users in a
// cell are indistinguishable by distance — defeating the distance-sorted
// trilateration documented in USENIX Security 2024 (KU Leuven). ~1.1 km cells.
export const GRID_CELL_DEG = 0.01; // ~1.11 km of latitude

export function snapCoord(coord: number, cell: number = GRID_CELL_DEG): number {
  return Math.round(coord / cell) * cell;
}
