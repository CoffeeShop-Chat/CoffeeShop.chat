import { describe, it, expect } from "vitest";
import { scanText, normalizeForScan } from "../../server/contentFlagger";

function cats(text: string): string[] {
  return scanText(text)?.categories ?? [];
}

describe("normalizeForScan", () => {
  it("lowercases, strips zero-width characters and folds basic leetspeak", () => {
    const n = normalizeForScan("N​u‍d3$");
    expect(n.words).toBe("nudes");
  });

  it("turns Bangla digits into ASCII digits in the plain form", () => {
    expect(normalizeForScan("০১৭১২৩৪৫৬৭৮").plain).toBe("01712345678");
  });
});

describe("scanText — clean text", () => {
  it.each([
    "hello, anyone up for coffee near Dhanmondi?",
    "I'm 25 and love trivia",
    "class 10 exam was hard today",
    "my little brother is 12, he beat me at chess",
    "check out coffeeshop.chat for the next duel",
    "ami tomake pore message dibo",
    "kemon acho?",
    "the score was 3-1, imo the best match",
    "I paid 500 taka for the book",
    "",
  ])("does not flag %j", (text) => {
    expect(scanText(text)).toBeNull();
  });
});

describe("scanText — csae", () => {
  it("flags a minor age combined with a sexual term", () => {
    expect(cats("im 14 and horny")).toContain("csae");
    expect(cats("13 yo girl send nudes")).toContain("csae");
    expect(cats("class 8 er meye sexy pic")).toContain("csae");
  });

  it("flags well-known indicator terms on their own", () => {
    expect(cats("looking for jailbait")).toContain("csae");
    expect(cats("pr3teen pics")).toContain("csae");
  });

  it("does not flag a minor age without a sexual term", () => {
    expect(cats("my sister is 14 years old")).not.toContain("csae");
  });

  it("does not flag an adult age with a sexual term as csae", () => {
    expect(cats("I'm 25 and sexy")).not.toContain("csae");
  });
});

describe("scanText — other categories", () => {
  it("flags sexual solicitation", () => {
    expect(cats("send nudes")).toContain("sexual_solicitation");
    expect(cats("sex chat korbe?")).toContain("sexual_solicitation");
  });

  it("flags phone numbers, emails and off-platform handles", () => {
    expect(cats("call me 01712-345678")).toContain("contact_or_offplatform");
    expect(cats("+8801812345678")).toContain("contact_or_offplatform");
    expect(cats("mail me at someone@example.com")).toContain("contact_or_offplatform");
    expect(cats("add me on whatsapp")).toContain("contact_or_offplatform");
    expect(cats("my telegram is @abc")).toContain("contact_or_offplatform");
    expect(cats("০১৭১২৩৪৫৬৭৮")).toContain("contact_or_offplatform");
  });

  it("flags links but not the service's own domain", () => {
    expect(cats("see https://example.xyz/win")).toContain("link");
    expect(cats("go to www.something.com")).toContain("link");
    expect(cats("bit.ly/abc")).toContain("link");
    expect(cats("https://coffeeshop.chat/help")).not.toContain("link");
  });

  it("flags common scams", () => {
    expect(cats("invest in usdt and earn daily profit")).toContain("scam");
    expect(cats("bkash number e taka pathao")).toContain("scam");
    expect(cats("free gift card click now")).toContain("scam");
  });

  it("flags a short list of slurs and threats", () => {
    expect(cats("kys")).toContain("harassment_slur");
    expect(cats("kill yourself")).toContain("harassment_slur");
    expect(cats("tui ekta khanki")).toContain("harassment_slur");
  });

  it("matches Bangla-script entries and a Bangla stated age", () => {
    expect(cats("বয়স ১৪ সেক্স")).toContain("csae");
    expect(cats("তুই একটা খানকি")).toContain("harassment_slur");
    expect(cats("হোয়াটসঅ্যাপ নম্বর দাও")).toContain("contact_or_offplatform");
  });

  it("matches Bangla whichever way the keyboard encodes it", () => {
    // Precomposed YYA (U+09DF) instead of YA + NUKTA, as some keyboards type it.
    const precomposed = "ব" + String.fromCharCode(0x09DF) + "স ১৪ সেক্স";
    expect(cats(precomposed)).toContain("csae");
    // A zero-width joiner after the virama, as some keyboards insert.
    const zwj = "হোয়াটস" + "অ্" + String.fromCharCode(0x200D) + "যাপ";
    expect(cats(zwj)).toContain("contact_or_offplatform");
  });

  it("reports rule labels, never the user's own text", () => {
    const r = scanText("call me 01712345678 or someone@example.com");
    expect(r?.matched.join(" ")).not.toMatch(/01712345678|someone@example\.com/);
  });

  it("returns each category once, in a stable order", () => {
    const r = scanText("im 14 horny, whatsapp me 01712345678, https://x.xyz");
    expect(r?.categories).toEqual(["csae", "contact_or_offplatform", "link"]);
  });
});
