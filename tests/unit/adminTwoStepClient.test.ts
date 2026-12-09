import { describe, it, expect } from "vitest";
import { backupCodesText, groupKey, minutesUntil, qrImageSource } from "../../client/src/lib/adminTwoStep";

describe("admin two-step client helpers", () => {
  it("groups the key in fours, as on the set-up screen", () => {
    expect(groupKey("JBSWY3DPEHPK3PXP")).toBe("JBSW Y3DP EHPK 3PXP");
    expect(groupKey("ABCDEFGHIJ")).toBe("ABCD EFGH IJ");
  });

  it("turns the server's SVG into an image source", () => {
    const src = qrImageSource('<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0h1"/></svg>');
    expect(src.startsWith("data:image/svg+xml;charset=utf-8,")).toBe(true);
    expect(decodeURIComponent(src.split(",")[1])).toContain("<svg");
  });

  it("the downloaded file lists every code, the account and the date", () => {
    const text = backupCodesText(["k7q2-9xmd", "3fhp-w8ra"], "admin@example.org", new Date("2026-12-10T08:00:00Z"));
    expect(text).toContain("Account: admin@example.org");
    expect(text).toContain("Made: 2026-12-10");
    expect(text).toContain("k7q2-9xmd\n3fhp-w8ra");
  });

  it("minutes left on a pause round up and never show zero", () => {
    const now = Date.parse("2026-12-10T10:00:00Z");
    expect(minutesUntil("2026-12-10T10:14:01Z", now)).toBe(15);
    expect(minutesUntil("2026-12-10T10:00:10Z", now)).toBe(1);
    expect(minutesUntil(undefined, now)).toBeNull();
  });
});
