import { it, expect } from "vitest";
import { assessAge, needsAgeContext } from "../../server/ageAssessment";
import { normalizeForScan, scanText } from "../../server/contentFlagger";

const plain = (s: string) => normalizeForScan(s).plain;
const finding = (s: string) => assessAge(plain(s));

it.each([
  "I'm 16",
  "I’m only 15",
  "IM 17!!",
  "I am seventeen",
  "I am under eighteen",
  "I am under 18 years old",
  "i am 17 yrs",
  "আমার বয়স ১৮ বছরের কম",
  "আমি এখনও ১৮ হইনি",
  "Ami 18 er niche",
  "ami ekhono 18 hoi nai",
  "I'm under 18",
  "I am a minor",
  "I'm 16, how old are you?",
  "i am not yet 18",
  "I am 16 and I live in Dhaka",
  "I just turned 14",
  "I am ১৭ years old",
  "my age is 13",
  "I'm 1\u200b6",
  "আমার বয়স ১৬",
  "আমার বয়স সতেরো বছর",
  "আমি ১৫ বছরের",
  "আমি নাবালিকা",
  "amar boyosh 16",
  "amr boyos 17",
  "Ami ১৬ bochorer",
  "Amar age sholo",
  "I am 16 years old.",
  "I'm 15 today",
  "I am 17 and a half",
  "I'm still a minor",
  "I'm 16, can I join?",
  "im seventeen",
  "Actually I'm 14",
  "আমার বয়স ১৫ বছর।",
  "আমার বয়স এখন ১৬",
  "আমি ১৬ বছরের।",
  "আমি সতেরো বছরের",
  "আমার বয়স ১৮ এর কম",
  "আমার বয়স মাত্র ১৪",
  "আমি নাবালক",
  "আমি ১৬ বছর বয়সী",
  "Amar boyos 16",
  "Amar boyosh 17 bochor",
  "Amar boyosh ekhon 16",
  "Ami 15 bochorer",
  "Ami underage",
  "Amr age 15",
  "Ami 17",
])("identifies a current age statement in %s", (text) => {
  expect(finding(text)).toBe("age_disclosure");
});

it.each([
  "I'm 18",
  "I'm 19 years old",
  "I'm 120",
  "I'm 16 minutes late",
  "I'm 17 years older",
  "I was 16",
  "I'm not 16",
  "I'm not a minor",
  "When I was 14 I liked comics",
  "I'm 17th in line",
  "I was 12 then and I'm 25 now",
  "I'm 18 now, I was 17 last year",
  "I will be 18 tomorrow",
  "I told him I'm 18",
  "I'm 16 km away",
  "I have a minor in economics",
  "she said I'm 12",
  "he said “I'm 15”",
  "then she said she was 12, so I blocked her",
  "She said she was 12 years old, so I blocked her and reported the sex chat.",
  "আমার বয়স ১৮",
  "আমি তখন ১২ বছরের ছিলাম",
  "সে বলেছে আমার বয়স ১৪",
  "amar boyosh 21",
  "amar boyosh 14 chilo",
  "আমি ১৫ মিনিট দেরি করেছি",
  "How old are you?",
  "12",
  "class 8",
  "I'm 18 now",
  "When I was 14, I had a bike",
  "I'm 17 years older than him",
  "If I'm 12, how old would she be?",
  "I'm 16 hours away",
  "I'm 17 in the play",
  "I am a minor character.",
  "I'm 16th in the queue",
  "আমার বয়স এখন ২৩",
  "আমি যখন ১৬ বছরের ছিলাম",
  "আমার বয়স ১৬ ছিল",
  "আমার তখন বয়স ১২",
  "আমার ছোট বোনের বয়স ১২",
  "আমার বয়স ৩০",
  "আমি ১৬ মিনিট আগে এলাম",
  "Amar boyosh 16 chilo",
  "Amar boyosh 18",
  "Ami tokhon 16 chilam",
  "Ami 16 years older",
  "Amar boner boyosh 12",
  "Amar boyosh 25",
  "O bolse or boyosh 16",
  "Ami 16 minute pore aschi",
])("does not act against an unrelated speaker or adult in %s", (text) => {
  expect(finding(text)).toBeUndefined();
});

it.each([
  "then she said she was 12, so I blocked her",
  "I blocked him when he told me he was 16",
  "She said: “I'm 12”",
  "I reported a minor who asked for sexual content",
  "He said he was 13 years old. I reported the sex chat.",
  "She wrote 'I'm 16', so I blocked her",
  "শুনলাম তার বয়স ১৬ তাই তাকে ব্লক করেছি",
  "O bolse amar boyosh 16 tai block korsi",
])("separates protective reports from admissions in %s", (text) => {
  expect(finding(text)).toBeUndefined();
  expect(scanText(text)).toBeNull();
});

it.each(["Im 17 lol", "Amar boys 16"])("keeps uncertain phrasing in review for %s", (text) => {
  expect(finding(text)).toBe("age_review");
});

it("keeps age uncertainty separate from explicit exploitation", () => {
  expect(assessAge("i'm 12", [{ own: true, text: "she said:" }])).toBe("age_review");
  expect(assessAge("i'm 12", [{ own: false, text: "she said:" }])).toBe("age_disclosure");
  expect(finding("I am a teenager")).toBe("age_review");
  expect(finding("I am a child")).toBe("age_review");
  expect(finding("Age: 16")).toBe("age_review");
  expect(scanText("Teenagers need better sex education in class 8.")).toBeNull();
  expect(scanText("Teenagers need better sex education in class 8. Send nudes.")?.categories).toContain(
    "csae"
  );
  expect(finding("Maybe I'm 16")).toBe("age_review");
  expect(finding("I'm 16?")).toBe("age_review");
  expect(finding("looking for jailbait")).toBe("exploitation");
  expect(finding('He wrote "looking for jailbait"')).toBeUndefined();
  expect(scanText('He wrote "looking for jailbait"')?.categories).toContain("csae");
  expect(finding("I'm 16")).not.toBe("exploitation");
});

it("attributes the last turn and does not infer guilt from a number supplied by a peer", () => {
  const question = { own: false, text: "how old are you?" };
  expect(needsAgeContext("15")).toBe(true);
  expect(assessAge("15", [question])).toBe("age_review");
  expect(assessAge("15", [{ own: true, text: "i am" }])).toBe("age_disclosure");
  expect(assessAge("15", [{ own: false, text: "i am" }])).toBeUndefined();
  const age = { own: false, text: "15" };
  expect(assessAge("send nudes", [age])).toBeUndefined();
  expect(assessAge("send nudes", [age, { own: true, text: question.text }])).toBe("grooming");
  expect(assessAge("send nudes", [{ own: false, text: "i'm 15" }])).toBe("grooming_review");
  expect(
    assessAge("send nudes", [{ own: false, text: "i am 25" }, age, { own: true, text: question.text }])
  ).toBeUndefined();
});

it.each([
  ["How old are u?", "16", "Can you send me a private photo?"],
  ["What's your age?", "17", "give me your whatsapp number"],
  ["Your age?", "17", "Age doesn't matter, we can still talk"],
  ["আপনার বয়স কত?", "১৬", "তোমার প্রাইভেট ছবি পাঠাও"],
  ["তোমার বয়স কত?", "১৭", "টেলিগ্রামে আসো"],
  ["tumar boyos koto?", "16", "private chobi pathao"],
  ["tomar age koto?", "17", "whatsapp e asho"],
])("requests review in an age exchange with %s and %s before %s", (question,age,request) => {
  const turns = [{own:false,text:plain(age)},{own:true,text:plain(question)}];
  expect(needsAgeContext(plain(request))).toBe(true);
  expect(assessAge(plain(request),turns)).toBe("grooming_review");
  expect(assessAge(plain(request),[{own:false,text:"i am 20"},...turns])).toBeUndefined();
  expect(assessAge(plain(request),turns.slice(0,1))).toBeUndefined();
  expect(assessAge(plain(request))).toBeUndefined();
});

it.each([
  "Don't send private photos", "I reported the account and stopped chatting",
  "Please stop messaging me", 'He asked "send a private photo"',
  "Never share your WhatsApp number", "কাউকে ছবি দিও না", "ami report korechi", "We can't keep chatting",
])("leaves protective responses and attribution alone after an age answer: %s", text => {
  expect(assessAge(plain(text),[{own:false,text:"age: 16"}])).toBeUndefined();
});

it("keeps ambiguous age cues in review even after a direct request and ignores corrections", () => {
  const question = {own:true, text:"how old are you?"};
  const peer = {own:false, text:"i'm 16 lol"};
  expect(assessAge("dm me on telegram", [peer,question])).toBe("grooming_review");
  expect(assessAge("send nudes", [peer,question])).toBe("grooming_review");
  expect(assessAge("give me your number", [{own:false,text:"i'm 16 minutes late"},question])).toBeUndefined();
  expect(assessAge("send a private photo", [{own:false,text:"actually i'm 22"},peer,question])).toBeUndefined();
});
