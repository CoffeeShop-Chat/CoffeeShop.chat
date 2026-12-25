/** The Privacy Policy says fonts come from our own server: Google Fonts would see every visitor's address. */
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync("client/src/fonts.css", "utf8");

describe("fonts", () => {
  it("are not requested from Google", () => {
    for (const file of ["client/index.html", "client/src/fonts.css", "client/src/index.css", "server/app.ts"]) {
      expect(readFileSync(file, "utf8"), file).not.toMatch(/fonts\.(googleapis|gstatic)/);
    }
  });
  it("exist for every face, and cover every family the theme names", () => {
    const urls = [...css.matchAll(/url\("\.\/(.*?)"\)/g)].map(m => m[1]);
    expect(urls.length).toBeGreaterThan(0);
    for (const url of urls) expect(existsSync(`client/src/${url}`), url).toBe(true);
    for (const family of ["Bricolage Grotesque", "Geist", "JetBrains Mono", "Young Serif"]) {
      expect(css).toContain(`font-family: "${family}"`);
    }
  });
  it("are never inlined, because the CSP blocks data: fonts", () => {
    expect(readFileSync("vite.config.ts", "utf8")).toMatch(/assetsInlineLimit:.*\.woff2.*false/);
  });
});
