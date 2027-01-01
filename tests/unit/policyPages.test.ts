import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import {
  archiveDocumentUrl,
  isPolicyPage,
  linkArchivePath,
  looksLikeMarkdown,
  policyDateLabel,
  policyHref,
} from "../../client/src/lib/policyPages";

// The three policy pages printed their date from a string typed into the page.
// On 2026-12-26 the child safety page said "13 June 2026" above a document that
// said "31 December 2026". The date now comes from the document itself.

const live = (name: string) => readFileSync(`client/public/${name}`, "utf8");

describe("policyDateLabel", () => {
  it("reads an effective date line", () => {
    expect(policyDateLabel("# Terms\n\n**Effective Date:** 31 December 2026\n**Version:** Beta-1.3")).toBe("Effective · 31 December 2026");
  });

  it("prefers the effective date when the last-updated line carries one", () => {
    expect(policyDateLabel("**Last updated:** 26 December 2026, effective 31 December 2026. Versions: /legal/archive.")).toBe(
      "Effective · 31 December 2026",
    );
  });

  it("falls back to the last-updated date", () => {
    expect(policyDateLabel("**Last updated:** 31 December 2026\n\nText.")).toBe("Last updated · 31 December 2026");
  });

  it("shows nothing rather than a guess when the document has no date", () => {
    expect(policyDateLabel("Failed to load the Child Safety Policy. Please try again later.")).toBeUndefined();
    expect(policyDateLabel("")).toBeUndefined();
  });

  it("gives each live document the date written in it", () => {
    for (const name of ["TOS.md", "PRIVACY.md", "CHILD-SAFETY.md"]) {
      const text = live(name);
      const label = policyDateLabel(text);
      expect(label, name).toMatch(/^(Effective|Last updated) · \d{1,2} [A-Z][a-z]+ \d{4}$/);
      expect(text, name).toContain(label!.split(" · ")[1]);
    }
  });

  it("is what the three pages use: none of them types a date of its own", () => {
    for (const page of ["terms", "privacy", "child-safety"]) {
      const source = readFileSync(`client/src/pages/${page}.tsx`, "utf8");
      expect(source, page).toContain("policyDateLabel(");
      expect(source, page).not.toMatch(/\d{1,2} (January|February|March|April|May|June|July|August|September|October|November|December) \d{4}/);
    }
  });
});

describe("policyHref: links inside a policy stay on the rendered pages", () => {
  it("sends the three current documents to their pages", () => {
    expect(policyHref("/TOS.md")).toBe("/terms");
    expect(policyHref("/PRIVACY.md")).toBe("/privacy");
    expect(policyHref("/CHILD-SAFETY.md")).toBe("/child-safety");
  });

  it("sends an archived file to its rendered page", () => {
    expect(policyHref("/legal/archive/TOS-beta-1.0.1_2026-07-04.md")).toBe("/legal/archive/TOS-beta-1.0.1_2026-07-04");
    expect(policyHref("/legal/archive/")).toBe("/legal/archive");
  });

  it("leaves every other link alone", () => {
    expect(policyHref("mailto:privacy@coffeeshop.chat")).toBe("mailto:privacy@coffeeshop.chat");
    expect(policyHref("https://example.org/a.md")).toBe("https://example.org/a.md");
    expect(policyHref("/privacy")).toBe("/privacy");
    expect(policyHref(undefined)).toBeUndefined();
  });
});

describe("linkArchivePath", () => {
  it("turns the bare archive address into a link", () => {
    expect(linkArchivePath("Versions are archived at /legal/archive.")).toBe("Versions are archived at [/legal/archive](/legal/archive).");
    expect(linkArchivePath("(previous versions archived at /legal/archive)")).toBe("(previous versions archived at [/legal/archive](/legal/archive))");
  });

  it("does not touch an address that is already a link or a longer path", () => {
    const linked = "See [the archive](/legal/archive) or /legal/archive/TOS-beta-1.0_2026-06-13.md";
    expect(linkArchivePath(linked)).toBe(linked);
  });

  it("links the address everywhere the live Terms and Privacy Policy print it", () => {
    for (const [name, times] of [["TOS.md", 1], ["PRIVACY.md", 2]] as const) {
      const linked = linkArchivePath(live(name));
      const link = "[/legal/archive](/legal/archive)";
      expect(linked.split(link).length - 1, name).toBe(times);
      // Nothing is left that still prints the address as plain text.
      expect(linked.split(link).join(""), name).not.toContain("/legal/archive");
    }
  });
});

describe("archiveDocumentUrl", () => {
  it("builds the file address for a listed version", () => {
    expect(archiveDocumentUrl("PRIVACY-beta-1.3.2_2026-12-31")).toBe("/legal/archive/PRIVACY-beta-1.3.2_2026-12-31.md");
  });

  it("refuses anything that is not a plain file name", () => {
    for (const bad of ["", "..", "../../TOS", "a/b", "a%2Fb", "index.md?x=1", "x".repeat(121)]) {
      expect(archiveDocumentUrl(bad), bad).toBeNull();
    }
  });

  it("covers every file the archive index lists", () => {
    const index = live("legal/archive/index.md");
    const listed = [...index.matchAll(/\]\(\/legal\/archive\/([^)]+)\.md\)/g)].map((m) => m[1]);
    expect(listed.length).toBeGreaterThanOrEqual(16);
    for (const name of listed) {
      expect(archiveDocumentUrl(name), name).toBe(`/legal/archive/${name}.md`);
      expect(() => live(`legal/archive/${name}.md`), name).not.toThrow();
    }
  });
});

describe("looksLikeMarkdown", () => {
  it("accepts a markdown answer", () => {
    expect(looksLikeMarkdown(true, "text/markdown; charset=UTF-8", "# Legal document archive")).toBe(true);
  });

  it("refuses the app's own page, which the server sends for a file that does not exist", () => {
    expect(looksLikeMarkdown(true, "text/html; charset=utf-8", "<!DOCTYPE html><html>")).toBe(false);
    expect(looksLikeMarkdown(true, null, "<!doctype html>")).toBe(false);
  });

  it("refuses an error answer and an empty one", () => {
    expect(looksLikeMarkdown(false, "text/markdown", "# x")).toBe(false);
    expect(looksLikeMarkdown(true, "text/markdown", "   ")).toBe(false);
  });
});

describe("isPolicyPage: pages that stay readable whatever the state of the account", () => {
  it("covers the policies, About and the whole archive", () => {
    for (const path of ["/privacy", "/terms", "/child-safety", "/delete-account", "/about", "/legal/archive", "/legal/archive/", "/legal/archive/TOS-beta-1.0_2026-06-13"]) {
      expect(isPolicyPage(path), path).toBe(true);
    }
  });

  it("covers nothing else", () => {
    for (const path of ["/", "/friends", "/legal", "/legal/archives", "/privacy/extra", "/terms2"]) {
      expect(isPolicyPage(path), path).toBe(false);
    }
  });
});
