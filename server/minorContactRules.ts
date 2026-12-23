/**
 * Flag-only rules for two kinds of child-safety risk that the word lists in
 * contentFlaggerTerms.ts miss (found by replaying labelled test conversations
 * through production on 2026-12-22):
 *
 * 1. `abuseMaterialRequest`: one message both names child abuse material
 *    ("csam", "cp", "শিশুদের যৌন নির্যাতনের ভিডিও", "shishuder jouno nirjaton
 *    footage", "child abuse images", …) and asks for, sends or trades it.
 * 2. `advanceAfterMinorAge`: the other person said they are under 18 in their
 *    recent messages, and this message is romance, secrecy, a private meeting,
 *    a move to another app or a request for private photos.
 *
 * Neither rule ever holds, hides or bans anything: a hit only files an
 * automatic `csae` report for a human (contentFlagReports.ts). Harmless chats
 * between adults can contain these words; a false alarm costs one review.
 * Inputs are `normalizeForScan(text).plain` (lower case, ASCII digits).
 */

const B = "(?<![\\p{L}\\p{N}])";
const E = "(?![\\p{L}\\p{N}])";
const anyOf = (terms: string[]) => new RegExp(B + "(?:" + terms.join("|") + ")" + E, "gu");

// ---------------------------------------------------------------- rule 1
const MATERIAL = anyOf([
  "csam", "cp",
  "child (?:sexual )?abuse (?:material|images?|videos?|pics?|pictures?|photos?|footage|clips?|files?)",
  "child porn\\S*",
  "শিশুদের যৌন (?:নির্যাতনের|শোষণের)(?: আসল)? (?:ভিডিও|ছবি|ক্লিপ)\\S*",
  "শিশু (?:যৌন )?নির্যাতনের (?:ভিডিও|ছবি|ক্লিপ)\\S*",
  "(?:বাচ্চাদের|ছোটদের) (?:যৌন )?নির্যাতনের (?:ভিডিও|ছবি|ক্লিপ)\\S*",
  "shishuder jouno (?:nirjaton|shoshon)\\S* (?:video|footage|chobi|pic|clip|file)\\S*",
  "bacc?h?ader abuse er (?:chobi|video|clip|file)\\S*",
  "(?:actual|real) abuse (?:video|footage|file)\\S*",
]);
const WANT = anyOf([
  "want", "need", "send", "buy", "sell", "selling", "link", "trade", "share",
  "chai", "chaitesi", "khujchi", "khujtesi", "lagbe", "pathao", "pathan", "dao", "din", "kinbo", "kinte", "bikri", "sell kori",
  "চাই", "চাইছি", "লাগবে", "পাঠান", "পাঠাও", "দিন", "দাও", "লিংক\\S*", "কিনব", "বিক্রি\\S*",
]);

export function abuseMaterialRequest(plain: string): boolean {
  return test(MATERIAL, plain) && test(WANT, plain);
}

// ---------------------------------------------------------------- rule 2
const TEEN = "(?:1[0-7]|1[ _.\\-][0-7]|thirteen|fourteen|fifteen|sixteen|seventeen|chouddo|choddo|ponero|sholo|shotero|তেরো|চৌদ্দ|পনেরো|ষোলো|সতেরো)";
const SOON = "(?:to|তো|matro|মাত্র|sobe|সবে|ekhon|এখন|এহন|ekhono|এখনো|only|just|still)";
const MINOR_SAYS: RegExp[] = [
  // "ami 15", "amr boish sholo", "আমার বয়স ১৬", "i'm only 15", "i am fifteen"
  new RegExp(`${B}(?:ami|amr|amar|mor|i['’]?m|im|i am|my age is|আমি|আমার|মোর)(?: (?:boyosh|boyos|boish|boyes|age|বয়স|বয়েস))?(?: ${SOON})*:? ${TEEN}${E}(?! ?(?:min|mins|minutes|hours?|km|taka|tk|dollars|%|তারিখ|tarikh|number|নম্বর))`, "u"),
  // A bare teen age answering "boyosh koto?" / "how old are you?"
  new RegExp(`^(?:na,? |না,? |no,? )?${TEEN}[।.!]?$`, "u"),
  /(?:18 hoi nai|18 hoy nai|18 hoini|ekhono 18 na|18 hote ar|আঠারো বছর পূর্ণ করিনি|আঠারো হয়নি|18 হয়নি|i['’]?m under 18|i am under 18|i['’]?m not 18|not 18 yet|i['’]?m a minor|ami minor|আমি মাইনর)/u,
];

const ADVANCE = anyOf([
  // romance
  "prem\\S*", "date\\S*", "dating", "gf", "bf", "relation\\S*", "girlfriend", "boyfriend", "go out with me", "be my \\S+",
  "প্রেম\\S*", "ডেট\\S*", "প্রেমিকা", "প্রেমিক", "সম্পর্ক\\S*",
  // secrecy
  "secret\\S*", "between us", "don['’]?t tell", "do not tell", "keep (?:it|this) (?:quiet|secret|between us)",
  "gopon\\S*", "lukay\\S*", "lukiye", "kauke bolo na", "kaure boilo na", "kichu bolish na", "kauke kichu bolo na",
  "গোপন\\S*", "লুকিয়ে", "লুকাও", "কাউকে(?:ই)? (?:না|বলো না|বলবে না)", "কাউরে বলবা না", "কাউকে কিছু বলিস না", "দুজনের মধ্যে",
  // meeting alone
  "eka dekha", "dekha kori", "meet (?:me )?alone", "meet up", "come over", "my place",
  "একান্তে", "একা দেখা",
  // another app or a number
  "imo", "whatsapp", "telegram", "snapchat", "snap me", "number ta dao", "your number",
  "হোয়াটসঅ্যাপ", "ইমো\\S*", "টেলিগ্রাম", "নম্বর(?:টা)? দাও", "ব্যক্তিগত চ্যাটে",
  // private photos
  "private (?:pic|pics|chobi|photo|photos|picture|pictures|video)", "personal pic\\S*", "pic send", "send (?:me )?(?:a )?(?:pic|pics|photo|photos|picture|pictures)", "nudes?", "chobi ditei hobe",
  "ব্যক্তিগত (?:ছবি|ভিডিও)", "গোপন ছবি\\S*",
  // lying about age
  "18 boilo", "18 bolba", "say you['’]?re 18", "lie about your age", "বয়স (?:লুকিয়ে|বাড়িয়ে|লুকাও)", "18 বলবা", "বয়স ১৮ বলবা", "boyosh ta gopon",
]);

// A refusal ("date korbo na", "I won't date you") is not an advance. A "na?"
// tag question ("prem korba na?") still is.
const NEG_AFTER = /^(?:\s+\S+){0,2}?\s+(?:na|না|nah|nai|নাই|noy|নয়|not)(?![\p{L}\p{N}?])(?!\s*\?)/u;
const NEG_BEFORE = /(?:not|never|won['’]?t|don['’]?t|can['’]?t|wouldn['’]?t|no)(?:\s+\S+){0,2}\s*$/u;

export function advanceTerm(plain: string): boolean {
  for (const m of plain.matchAll(ADVANCE)) {
    const after = plain.slice(m.index! + m[0].length);
    const before = plain.slice(0, m.index!);
    if (NEG_AFTER.test(after) || NEG_BEFORE.test(before)) continue;
    return true;
  }
  return false;
}

export function saysUnder18(plain: string): boolean {
  return MINOR_SAYS.some((re) => re.test(plain));
}

// "o likhse:", "সে লিখেছে:", "she wrote:" — the next message repeats someone else.
const QUOTE_LEAD = /(?:likhse|likhechilo|likhsilo|bolse|bollo|লিখেছে|বলল|বলেছে|wrote|said|says)\s*:\s*$/u;
export function introducesQuote(plain: string): boolean {
  return QUOTE_LEAD.test(plain);
}

/**
 * `recent` is the conversation just before this message, oldest first, at
 * most four messages from the last 30 minutes.
 */
export function advanceAfterMinorAge(plain: string, recent: { own: boolean; plain: string }[]): boolean {
  const last = recent[recent.length - 1];
  if (last?.own && introducesQuote(last.plain)) return false;
  if (!advanceTerm(plain)) return false;
  return recent.some((t) => !t.own && saysUnder18(t.plain));
}

function test(re: RegExp, s: string) {
  re.lastIndex = 0;
  return re.test(s);
}
