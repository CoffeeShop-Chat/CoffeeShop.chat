/**
 * deviceLabel turns an admin's User-Agent into a fixed label. The Edge check
 * used /Edg[A-Za-z]*\//, which backtracks polynomially on a crafted header
 * (CodeQL, public PR #35) and runs during admin sign-in.
 */
import { describe, it, expect } from "vitest";
import { deviceLabel } from "../../server/adminSessionSecurity";

describe("deviceLabel", () => {
  it("recognises Edge on desktop, Android and iOS", () => {
    expect(deviceLabel("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36 Edg/120.0")).toBe("Edge on Windows");
    expect(deviceLabel("Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/120.0 Mobile Safari/537.36 EdgA/120.0")).toBe("Edge on Android");
    expect(deviceLabel("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 EdgiOS/120.0 Mobile/15E148 Safari/604.1")).toBe("Edge on iOS");
  });
  it("still recognises the other browsers", () => {
    expect(deviceLabel("Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 Chrome/120.0 Safari/537.36")).toBe("Chrome on macOS");
    expect(deviceLabel("Mozilla/5.0 (X11; Linux x86_64; rv:121.0) Gecko/20100101 Firefox/121.0")).toBe("Firefox on Linux");
  });
  it("handles a hostile header quickly", () => {
    const evil = "edg".repeat(20000);
    const start = performance.now();
    deviceLabel(evil);
    expect(performance.now() - start).toBeLessThan(50);
  });
});
