import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";

// The script every visitor downloads first was 1.06 MB (measured 2026-12-29
// from the build's source map). 333 KB of it was the admin panel, which two
// people use, and 158 KB was the Markdown library that only the policy pages
// need. Both came in through static imports in client/src/App.tsx. A page
// imported with lazyWithReload gets its own file, fetched when the page is
// opened.

const app = readFileSync("client/src/App.tsx", "utf8");

describe("what the first script carries", () => {
  const onDemand = [
    "admin",
    "adminLogin",
    "adminPasswordResetRequest",
    "adminPasswordResetForm",
    "terms",
    "privacy",
    "child-safety",
    "legal-archive",
    // Shows a Markdown document too: imported statically, it alone brought the
    // whole Markdown library back into the first script (2026-12-29).
    "delete-account",
  ];

  it.each(onDemand)("loads the %s page on demand, not with the first script", (page) => {
    expect(app).not.toMatch(new RegExp(`^import [^\\n]+ from "@/pages/${page}";`, "m"));
    expect(app).toMatch(new RegExp(`lazyWithReload\\(\\(\\) => import\\("@/pages/${page}"\\)\\)`));
  });

  it("uses lazyWithReload for every page loaded on demand, so a tab from before a deploy reloads once instead of breaking", () => {
    expect(app).not.toMatch(/\blazy\(/);
    expect(app).not.toMatch(/React\.lazy/);
  });

  it("shows the branded placeholder while such a page loads", () => {
    expect(app).toMatch(/<Suspense fallback=\{<BrandedLoader \/>\}>\s*<Switch>/);
  });

  it("keeps the first page itself in the first script", () => {
    expect(app).toMatch(/^import Home from "@\/pages\/home";/m);
  });
});
