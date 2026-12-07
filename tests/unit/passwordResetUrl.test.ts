import { describe, it, expect } from "vitest";
import { buildPasswordResetUrl } from "../../server/emailService";
import { adminPanelPath } from "../../server/adminPanelPath";

// The emailed link must land on a route the client router actually serves:
// users -> /password-reset/:token ; admins -> <ADMIN_PANEL_PATH>/reset-password/:token.
// A bare /reset-password/:token matches NEITHER router entry (prod bug, 2026-07-10).
describe("buildPasswordResetUrl", () => {
  it("defaults to the user reset route", () => {
    expect(buildPasswordResetUrl("tok123")).toMatch(/\/password-reset\/tok123$/);
  });
  it("admin path lands on the admin panel reset route", () => {
    expect(buildPasswordResetUrl("tok123", `${adminPanelPath("/staff-door")}/reset-password`)).toMatch(
      /\/staff-door\/reset-password\/tok123$/,
    );
  });
  it("never produces the unrouted bare /reset-password path", () => {
    expect(buildPasswordResetUrl("tok123")).not.toMatch(/\/\/?reset-password\/tok123$/);
  });
});
