import { describe, expect, it } from "vitest";
import { cleanTagValue, parseAdAttribution } from "../../client/src/lib/adAttribution";
import { readMetaPixelId } from "../../client/src/lib/metaPixel";

describe("parseAdAttribution", () => {
  it("reads the utm tags of a Meta ad landing", () => {
    expect(parseAdAttribution("?utm_source=facebook&utm_medium=paid&utm_campaign=bish-shobdo&utm_content=A")).toEqual({
      utm_source: "facebook",
      utm_medium: "paid",
      utm_campaign: "bish-shobdo",
      utm_content: "a",
      from_meta: true,
    });
  });

  it("treats an fbclid alone as a Meta visit", () => {
    expect(parseAdAttribution("?fbclid=IwAR0abc")).toEqual({ from_meta: true });
  });

  it("does not mark other sources as Meta", () => {
    expect(parseAdAttribution("?utm_source=google&utm_content=c")).toEqual({ utm_source: "google", utm_content: "c" });
  });

  it("returns null for an untagged visit", () => {
    expect(parseAdAttribution("")).toBeNull();
    expect(parseAdAttribution("?ref=home")).toBeNull();
  });

  it("drops values that are not short tags", () => {
    expect(parseAdAttribution("?utm_content=someone%40example.com")).toBeNull();
    expect(parseAdAttribution(`?utm_content=${"x".repeat(65)}`)).toBeNull();
  });
});

describe("cleanTagValue", () => {
  it("lowercases and trims", () => {
    expect(cleanTagValue("  C ")).toBe("c");
  });
  it("rejects spaces and symbols", () => {
    expect(cleanTagValue("a b")).toBeUndefined();
    expect(cleanTagValue("<script>")).toBeUndefined();
    expect(cleanTagValue(null)).toBeUndefined();
  });
});

describe("readMetaPixelId", () => {
  it("accepts a digit id and rejects anything else", () => {
    expect(readMetaPixelId("1234567890123456")).toBe("1234567890123456");
    expect(readMetaPixelId(" 1234567890123456 ")).toBe("1234567890123456");
    expect(readMetaPixelId(undefined)).toBeNull();
    expect(readMetaPixelId("")).toBeNull();
    expect(readMetaPixelId("%VITE_META_PIXEL_ID%")).toBeNull();
    expect(readMetaPixelId("12ab")).toBeNull();
  });
});
