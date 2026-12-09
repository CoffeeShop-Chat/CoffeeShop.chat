import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
const __dirname = fileURLToPath(new URL(".", import.meta.url));

describe("admin login limiter", () => {
  it("admin login route uses the strict loginLimiter", () => {
    const src = readFileSync(resolve(__dirname, "../../server/adminRoutes.ts"), "utf8");
    const loginLine = src.split("\n").find((l) => l.includes("/api/admin/auth/login") && l.includes("app.post"));
    expect(loginLine).toBeTruthy();
    expect(loginLine!).toContain("loginLimiter");
  });

  it("the second-step routes that take a code use it too", () => {
    const src = readFileSync(resolve(__dirname, "../../server/adminTwoStepRoutes.ts"), "utf8");
    for (const path of [
      "/api/admin/auth/two-step/verify",
      "/api/admin/auth/two-step/setup/confirm",
      "/api/admin/two-step/backup-codes",
      "/api/admin/two-step/move/confirm",
    ]) {
      const line = src.split("\n").find((l) => l.includes(`"${path}"`) && l.includes("app.post"));
      expect(line, path).toBeTruthy();
      expect(line!, path).toContain("loginLimiter");
    }
  });
});
