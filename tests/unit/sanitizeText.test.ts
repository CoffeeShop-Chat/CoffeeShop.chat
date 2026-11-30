import { describe, it, expect } from "vitest";
import { sanitizeText } from "../../server/security";

describe("sanitizeText", () => {
  it("strips angle brackets", () => {
    const out = sanitizeText("<script>hi</script>");
    expect(out).not.toContain("<");
    expect(out).not.toContain(">");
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
