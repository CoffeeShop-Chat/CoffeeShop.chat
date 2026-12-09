import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { API_VERSION } from "@shared/constants";

// The mobile app cannot import VALUES from shared/ at runtime (its @shared alias
// points at mobile/src/types), so it keeps its own copy of API_VERSION — the
// newest interface that app understands. The two must move together.
//
// The mobile file is read as text, not imported: a root test must never import
// from mobile/ (CI does not install mobile's node_modules).
describe("API_VERSION mirror", () => {
  it("mobile/src/types/constants.ts carries the same number as shared/constants.ts", () => {
    const file = fileURLToPath(new URL("../../mobile/src/types/constants.ts", import.meta.url));
    const match = /^export const API_VERSION = (\d+);$/m.exec(readFileSync(file, "utf8"));
    expect(match, "mobile/src/types/constants.ts must export API_VERSION as a plain number").not.toBeNull();
    expect(Number(match![1])).toBe(API_VERSION);
  });
});
