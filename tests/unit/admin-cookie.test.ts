import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
const __dirname = fileURLToPath(new URL(".", import.meta.url));

const read = (file: string) => readFileSync(resolve(__dirname, "../../server", file), "utf8");

describe("admin cookie secure flag", () => {
  const routes = read("adminRoutes.ts");
  const twoStep = read("adminTwoStepRoutes.ts");

  it("the shared cookie options honour HTTPS_ENABLED", () => {
    const options = twoStep.slice(twoStep.indexOf("export function adminCookieOptions"));
    expect(options.slice(0, 300)).toContain("process.env.HTTPS_ENABLED");
  });

  it("every adminSessionToken cookie is set with the shared options", () => {
    for (const src of [routes, twoStep]) {
      const sets = src.match(/res\.cookie\(\s*['"]adminSessionToken['"][^)]*\)/g) ?? [];
      for (const call of sets) expect(call).toContain("adminCookieOptions(");
    }
    expect((routes + twoStep).match(/res\.cookie\(\s*['"]adminSessionToken['"]/g)?.length).toBeGreaterThanOrEqual(2);
  });

  it("every clear of it carries the HTTPS_ENABLED-aware flags", () => {
    // logout + check-auth clear inline; cancelling the second step uses the shared options.
    expect(routes.split("process.env.HTTPS_ENABLED").length - 1).toBeGreaterThanOrEqual(2);
    expect(twoStep).toMatch(/clearCookie\(\s*["']adminSessionToken["'],\s*\{\s*\.\.\.adminCookieOptions\(/);
    // No bare clearCookie for the admin token (would not reliably clear with mismatched attrs).
    for (const src of [routes, twoStep]) expect(src).not.toMatch(/clearCookie\(\s*['"]adminSessionToken['"]\s*\)/);
  });
});
