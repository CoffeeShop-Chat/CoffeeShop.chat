import { describe, expect, it } from "vitest";
import { messageFingerprints, repeatMessageMaxPeople, shortTextFingerprint } from "../../server/repeatMessages";

const shared = (a: string, b: string) => {
  const other = new Set(messageFingerprints(b));
  return messageFingerprints(a).some((p) => other.has(p));
};

describe("messageFingerprints", () => {
  const pitch = "I earn good money from home every single day, ask me how you can join too";

  it("matches the same text despite case, emoji, digits and punctuation", () => {
    expect(shared(pitch, `${pitch.toUpperCase()}!!! 🎉 4821`)).toBe(true);
  });
  it("matches when only the greeting name or the ending changes", () => {
    expect(shared(`Hi Rahim! ${pitch}`, `Hello dear Karima, ${pitch}`)).toBe(true);
    expect(shared(`${pitch} xkqz`, `${pitch} plmr`)).toBe(true);
  });
  it("matches a reused link, number, handle or email inside different words", () => {
    expect(shared("look https://www.Spam.example.com/a", "this one: spam.example.com/a !")).toBe(true);
    expect(shared("call 01712-345678", "my number +88 01712 345678")).toBe(true);
    expect(shared("কল করো ০১৭১২৩৪৫৬৭৮", "call 01712345678")).toBe(true);
    expect(shared("find me @cool.girl22", "telegram @cool.girl22 ok")).toBe(true);
    expect(shared("mail me a@gmail.com", "or a@gmail.com")).toBe(true);
  });
  it("matches repeated Bangla text", () => {
    const bn = "আমি ঢাকায় থাকি আর প্রতিদিন ঘরে বসে অনেক টাকা আয় করি তুমিও পারবে";
    expect(shared(bn, `${bn} 😀`)).toBe(true);
  });
  it("ignores ordinary short greetings and links to this site", () => {
    for (const text of ["hi", "hello, how are you doing today?", "kemon acho?", "play a duel: https://coffeeshop.chat/duels", ""]) {
      expect(messageFingerprints(text)).toEqual([]);
    }
  });
  it("keeps different messages and different addresses at one provider apart", () => {
    expect(shared(pitch, "I saw your post about old Bangla films, which one would you watch first?")).toBe(false);
    expect(shared("a@gmail.com", "b@gmail.com")).toBe(false);
  });
  it("returns only hashes, and a bounded number", () => {
    const many = messageFingerprints(Array.from({ length: 30 }, (_, i) => `site${i}.com`).join(" "));
    expect(many.length).toBeLessThanOrEqual(6);
    for (const p of [...many, ...messageFingerprints(pitch)]) expect(p).toMatch(/^[0-9a-f]{32}$/);
  });
});

describe("shortTextFingerprint", () => {
  const ADS = ["Free coffee today! Claim your coupon now!", "ফ্রি কফি! এখনই কুপন নিন!", "Free coffee! Ekhoni coupon nin!"];

  it("recognises a short ad again, in English, Bengali and Banglish", () => {
    const prints = ADS.map(shortTextFingerprint);
    for (const print of prints) expect(print).toMatch(/^[0-9a-f]{32}$/);
    expect(new Set(prints).size).toBe(3);
    expect(shortTextFingerprint("FREE coffee today 🎉 claim your coupon NOW 50")).toBe(prints[0]);
  });
  it("leaves greetings and small talk alone", () => {
    for (const text of [
      "", "hi", "hello, how are you doing today?", "Hi there! Nice to meet you, how are you?", "where are you from?",
      "kemon acho?", "Assalamu alaikum bhai, kemon achen?", "হ্যালো, কেমন আছো তুমি?", "আসসালামু আলাইকুম ভাই কেমন আছেন",
    ]) expect(shortTextFingerprint(text), text).toBeNull();
  });
  it("leaves a text to messageFingerprints when that one has something to compare", () => {
    expect(shortTextFingerprint("free coffee for everyone at cafe.example.com today")).toBeNull();
    expect(shortTextFingerprint("I earn good money from home every single day, ask me how you can join too")).toBeNull();
  });
});

it("accepts only a positive whole number of people", () => {
  expect(repeatMessageMaxPeople("8")).toBe(8);
  for (const bad of [undefined, "", "0", "-1", "2.5", "x"]) expect(repeatMessageMaxPeople(bad)).toBe(5);
});
