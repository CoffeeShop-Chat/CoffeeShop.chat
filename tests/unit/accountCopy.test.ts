/**
 * Pre-launch walkthrough fixes (2026-12-16): sign-out warning for accounts
 * that can't sign back in, honest notification wording when web push is not
 * configured, and the data-export file name.
 */
import { describe, it, expect } from "vitest";
import {
  signOutRisk,
  notificationDescription,
  notificationsEnabledMessage,
  exportFileName,
} from "@/lib/accountCopy";

describe("signOutRisk", () => {
  it("is 'anonymous' when no email is linked: the account is lost on sign-out", () => {
    expect(signOutRisk({ hasEmail: false, emailVerified: false })).toBe("anonymous");
    expect(signOutRisk(undefined)).toBe("anonymous");
  });
  it("is 'unverified' when an email is linked but not verified yet", () => {
    expect(signOutRisk({ hasEmail: true, emailVerified: false })).toBe("unverified");
  });
  it("is 'none' with a verified email", () => {
    expect(signOutRisk({ hasEmail: true, emailVerified: true })).toBe("none");
  });
});

describe("notificationDescription", () => {
  it("never promises closed-tab alerts when web push is not configured", () => {
    const text = notificationDescription({ supported: true, permission: "granted", pushConfigured: false });
    expect(text).not.toMatch(/closed/i);
    expect(text).toMatch(/open/i);
  });
  it("mentions closed-tab alerts only when web push is configured", () => {
    expect(notificationDescription({ supported: true, permission: "granted", pushConfigured: true })).toMatch(/closed/i);
  });
  it("explains unsupported and denied states", () => {
    expect(notificationDescription({ supported: false, permission: "default", pushConfigured: true })).toMatch(/not supported/i);
    expect(notificationDescription({ supported: true, permission: "denied", pushConfigured: true })).toMatch(/browser settings/i);
  });
  it("the enabled toast follows the same rule", () => {
    expect(notificationsEnabledMessage(false)).not.toMatch(/closed/i);
    expect(notificationsEnabledMessage(true)).toMatch(/closed/i);
  });
});

describe("exportFileName", () => {
  it("names the file after the site, the user and the date", () => {
    expect(exportFileName("KindFox92", new Date("2026-12-17T10:00:00Z"))).toBe("coffeeshop-data-KindFox92-2026-12-17.json");
  });
  it("keeps the name safe for any username", () => {
    expect(exportFileName("../a b", new Date("2026-12-17T10:00:00Z"))).toBe("coffeeshop-data-a-b-2026-12-17.json");
  });
});
