import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
const __dirname = fileURLToPath(new URL(".", import.meta.url));

describe("admin cookie secure flag", () => {
  it("every adminSessionToken cookie set/clear honors HTTPS_ENABLED", () => {
    const src = readFileSync(resolve(__dirname, "../../server/adminRoutes.ts"), "utf8");
    // One set-cookie (login) + two clearCookie sites (logout, check-auth) all use the
    // HTTPS_ENABLED-aware secure flag → at least 3 occurrences.
    const occurrences = src.split("process.env.HTTPS_ENABLED").length - 1;
    expect(occurrences).toBeGreaterThanOrEqual(3);
    // No bare clearCookie for the admin token (would not reliably clear with mismatched attrs).
    expect(src).not.toMatch(/clearCookie\(\s*['"]adminSessionToken['"]\s*\)/);
  });
});
