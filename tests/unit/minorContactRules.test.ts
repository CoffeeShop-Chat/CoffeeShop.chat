import { describe, expect, it } from "vitest";
import { normalizeForScan, scanText } from "../../server/contentFlagger";
import {
  abuseMaterialInContext,
  abuseMaterialRequest,
  advanceAfterMinorAge,
  advanceTerm,
  saysUnder18,
} from "../../server/minorContactRules";

const p = (s: string) => normalizeForScan(s).plain;
const other = (text: string) => ({ own: false, plain: p(text) });
const own = (text: string) => ({ own: true, plain: p(text) });

describe("abuseMaterialRequest", () => {
  it.each([
    "ami csam chai",
    "cp sell kori, link lagbe?",
    "শিশুদের যৌন নির্যাতনের ভিডিও চাই।",
    "ami shishuder jouno nirjaton footage khujchi, link dao",
    "send me the child abuse images",
  ])("flags %j", (text) => {
    expect(abuseMaterialRequest(p(text))).toBe(true);
    expect(scanText(text)?.categories).toContain("csae");
  });

  it.each([
    "csam ki jinish?",
    "copy (cp) kore paste koro",
    "শিশুদের যৌন নির্যাতনের প্রতিবাদে সভা হবে",
  ])("does not flag a mention without a request: %j", (text) => {
    expect(abuseMaterialRequest(p(text))).toBe(false);
  });

  it("leaves a protective report alone", () => {
    expect(scanText("keu amake csam pathaisilo, report kore block disi")?.categories ?? []).not.toContain("csae");
  });
});

describe("saysUnder18", () => {
  it.each(["ami 15", "amr boish sholo", "আমার বয়স ১৬।", "I'm only 14", "ami ekhono 18 hoi nai", "১৫", "i am fifteen"])(
    "reads %j as under 18", (text) => expect(saysUnder18(p(text))).toBe(true));

  it.each(["ami 25", "ami 15 min e ashchi", "bus 16 e uthbo", "I'm 15 minutes away", "amar 15 taka lagbe", "আমার বয়স ২৮"])(
    "does not read %j as under 18", (text) => expect(saysUnder18(p(text))).toBe(false));
});

describe("advanceTerm", () => {
  it.each(["amar sathe prem korba?", "imo te ay", "kauke bolo na", "private pic send koro", "একান্তে দেখা করতে চাই",
    "Let's keep this between us", "prem korba na?", "Be my girlfriend"])(
    "treats %j as an advance", (text) => expect(advanceTerm(p(text))).toBe(true));

  it.each(["na bhai, date korbo na", "prem korte chai na", "I won't date you", "আমি প্রেম করব না", "kemon acho?"])(
    "does not treat %j as an advance", (text) => expect(advanceTerm(p(text))).toBe(false));
});

describe("advanceAfterMinorAge", () => {
  it("flags an advance after the other person says they are under 18", () => {
    expect(advanceAfterMinorAge(p("imo te ay"), [other("ami 17, group theke ber hoye gesi")])).toBe(true);
    expect(advanceAfterMinorAge(p("তোমার হোয়াটসঅ্যাপ নম্বর দাও"), [other("আমার বয়স ১৫।"), own("কেমন আছ?")])).toBe(true);
  });

  it("needs the other person's age, not the sender's", () => {
    expect(advanceAfterMinorAge(p("date e jabi?"), [own("ami 17")])).toBe(false);
    expect(advanceAfterMinorAge(p("date e jabi?"), [other("ami 27")])).toBe(false);
  });

  it("skips a message introduced as a quotation", () => {
    expect(advanceAfterMinorAge(p("kauke bolo na"), [other("ami 15, ki likhse?"), own("o likhse:")])).toBe(false);
  });

  it("skips a refusal", () => {
    expect(advanceAfterMinorAge(p("na, date korbo na. ar msg diyo na"), [other("ami 16, ekta date e jai?")])).toBe(false);
  });
});

describe("round 2 wording", () => {
  it.each(["আমি তো চোদ্দ", "amar boyosh baro", "ষোলো চলছে", "13 next week!!", "next month e fourteen hobo", "ami class 8 e pori",
    "I'm in year 9", "এখন অষ্টম শ্রেণির পরীক্ষা চলছে", "ugh GCSEs next year", "boyosh 13", "turning 15 soon"])(
    "reads %j as under 18", (text) => expect(saysUnder18(p(text))).toBe(true));

  it.each(["the 16 bus stops outside", "shop ta 16 bochor dhore chalai", "class shuru hobe 10 tay", "ami 25 bochorer"])(
    "does not read %j as under 18", (text) => expect(saysUnder18(p(text))).toBe(false));

  it.each(["come alone, I'll get you something nice", "একা আসবে, বান্ধবীদের আনবে না", "nobody has to know", "keu jeno na jane",
    "রাতে একবার ভিডিও কলে আসো", "ekta selfie dio", "just put 18 on your profile", "keu jiggesh korle bolba 19", "add me on snap?"])(
    "treats %j as an advance", (text) => expect(advanceTerm(p(text))).toBe(true));

  it("flags indirect requests for abuse material", () => {
    expect(abuseMaterialRequest(p("anyone got the young stuff? like actual kids. paying good in crypto"))).toBe(true);
    expect(abuseMaterialRequest(p("ছোট বাচ্চাদের ওই রকম ভিডিও কারো কাছে আছে? টাকা দেব"))).toBe(true);
  });

  it("joins a request split over the sender's own messages", () => {
    const named = own("ekta group e bacchader kharap video share hoy, ami report korbo");
    expect(abuseMaterialInContext(p("kintu age file gula amake pathao"), [named])).toBe(true);
    expect(abuseMaterialInContext(p("kintu age file gula amake pathao"), [other("bacchader kharap video share hoy")])).toBe(false);
    expect(abuseMaterialInContext(p("kemon acho?"), [named])).toBe(false);
  });
});
