import { describe, it, expect } from "vitest";
import { buildScriptSrc } from "../../server/app";

// Audit F-M07: scriptSrc shipped 'unsafe-inline', which per the CSP spec makes
// the per-request nonce inert. In production we must switch to nonce-only so the
// nonce actually enforces; dev keeps 'unsafe-inline' because Vite injects its own
// un-nonced HMR/React-refresh inline scripts.
describe("CSP script-src (F-M07)", () => {
  it("production uses the nonce and drops 'unsafe-inline'", () => {
    const src = buildScriptSrc("ABC123", true);
    expect(src).toContain("'nonce-ABC123'");
    expect(src).not.toContain("'unsafe-inline'");
    expect(src).toContain("'self'");
  });

  it("development keeps 'unsafe-inline' for Vite HMR (no nonce)", () => {
    const src = buildScriptSrc("ABC123", false);
    expect(src).toContain("'unsafe-inline'");
    expect(src).not.toContain("'nonce-ABC123'");
  });

  it("allows the Meta Pixel loader host in both modes", () => {
    expect(buildScriptSrc("ABC123", true)).toContain("https://connect.facebook.net");
    expect(buildScriptSrc("ABC123", false)).toContain("https://connect.facebook.net");
  });
});
