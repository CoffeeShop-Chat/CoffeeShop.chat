import { describe, it, expect } from "vitest";
import { sanitizeText } from "../../server/security";

describe("sanitizeText", () => {
  it("breaks anything that looks like an HTML tag", () => {
    for (const evil of ["<script>hi</script>", "<img src=x onerror=alert(1)>", "<!-- x -->", "<?xml?>", "< script>", "<\nscript>", "<<script>alert(1)<</script>", "< <b>x", "<<<<img src=x>"]) {
      expect(sanitizeText(evil), evil).not.toMatch(/<\s*[a-zA-Z/!?]/);
    }
  });

  // Every < and > used to be deleted, so "DM U1->U2" arrived as "DM U1-U2"
  // (5-user test, 2026-12-16). Lone brackets are ordinary text.
  it("keeps angle brackets that are not part of a tag", () => {
    expect(sanitizeText("love you <3")).toBe("love you <3");
    expect(sanitizeText("x > 5 and y < 2")).toBe("x > 5 and y < 2");
    expect(sanitizeText("DM U1->U2 <-- this")).toBe("DM U1->U2 <-- this");
    expect(sanitizeText(">> quoted")).toBe(">> quoted");
  });

  it("truncates to maxLength and trims", () => {
    expect(sanitizeText("  hello  ")).toBe("hello");
    expect(sanitizeText("abcdef", 3)).toBe("abc");
  });

  it("strips control characters but preserves tab/newline", () => {
    expect(sanitizeText("a\u0007bc")).toBe("abc"); // bell char removed
    expect(sanitizeText("line1\nline2\tend")).toBe("line1\nline2\tend");
  });

  it("strips BOM but preserves emoji zero-width joiners", () => {
    expect(sanitizeText("he\uFEFFllo")).toBe("hello"); // BOM removed
    // ZWJ (U+200D) must survive: a family emoji is a ZWJ sequence.
    const family = "\uD83D\uDC68\u200D\uD83D\uDC69\u200D\uD83D\uDC67";
    expect(sanitizeText(family)).toBe(family);
  });

  it("strips Unicode bidi override/embedding/isolate controls (text-spoofing)", () => {
    // U+202E RIGHT-TO-LEFT OVERRIDE + U+202C POP DIRECTIONAL FORMATTING visually reverse text
    expect(sanitizeText("hello\u202Eworld\u202C")).toBe("helloworld");
    // isolates U+2066..U+2069
    expect(sanitizeText("a\u2066b\u2067c\u2069d")).toBe("abcd");
    // embeddings U+202A/U+202B
    expect(sanitizeText("x\u202Ay\u202Bz")).toBe("xyz");
  });

  it("preserves ZWNJ/ZWJ used by Bengali/Indic conjuncts", () => {
    // ZWNJ (U+200C) and ZWJ (U+200D) are load-bearing in Bengali \u2014 must survive
    expect(sanitizeText("ab\u200Ccd")).toBe("ab\u200Ccd");
    expect(sanitizeText("\u09B0\u200D\u09CD")).toBe("\u09B0\u200D\u09CD");
  });
});
