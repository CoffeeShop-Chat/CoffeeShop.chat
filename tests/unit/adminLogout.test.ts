import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
const __dirname = fileURLToPath(new URL(".", import.meta.url));

// The logout route needs the admin CSRF token. The panel's Logout button used a
// bare fetch without it, so the server answered 403 and the admin session was
// never ended (found 2026-12-10). It must go through apiRequest, which adds the
// admin token.
describe("admin panel Logout", () => {
  it("sends the logout through apiRequest (with the admin CSRF token)", () => {
    const src = readFileSync(resolve(__dirname, "../../client/src/pages/admin.tsx"), "utf8");
    const handler = src.slice(src.indexOf("async function handleLogout"), src.indexOf("function handlePasswordModalClose"));
    expect(handler).toContain("apiRequest('POST', '/api/admin/auth/logout')");
    expect(handler).not.toMatch(/fetch\(\s*['"]\/api\/admin\/auth\/logout/);
  });
});
