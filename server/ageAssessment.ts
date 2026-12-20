// Input is normalizeForScan(text).plain, with digits preserved. Keep these
// rules separate from general language check-ins and user report reasons.
export type SafetyFinding = "age_disclosure" | "age_review" | "exploitation" | "grooming" | "grooming_review";
export function requiresHold(finding: SafetyFinding) {
  return finding === "age_disclosure" || finding === "exploitation" || finding === "grooming";
}
export type Turn = { own: boolean; text: string };

const number = "(?:[1-9]|1[0-7])";
const english = "(?:" + number + "|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen)";
const bengali = "(?:" + number + "|দশ|এগারো|বারো|তেরো|চৌদ্দ|পনেরো|ষোলো|ষোল|সতেরো|সতের)";
const banglish = "(?:" + number + "|dosh|egaro|baro|tero|chouddo|ponero|sholo|solo|sotero|shotero)";

const firstPerson = [
  "(?:i(?:'m|m| am)|my age is) (?:only |just )?" +
    english +
    "(?: years? old| years? of age| yrs?(?: old)?| yo| y/o| and a half)?",
  "i(?:'m|m| am) (?:still )?(?:under ?18(?: years old)?|under eighteen|underage|a minor|not yet 18|not 18 yet)",
  "i (?:just )?turned " + english,
  "আমার (?:বয়স|বয়স) (?:এখন |মাত্র )?" + bengali + "(?: বছর)?",
  "আমি (?:মাত্র )?" + bengali + " বছর(?:ের| বয়সী| বয়সী)",
  "আমি (?:অপ্রাপ্তবয়স্ক|নাবালক|নাবালিকা)|আমার (?:বয়স|বয়স) 18 (?:এর|বছরের) (?:কম|নিচে)",
  "(?:amar|amr) (?:boyo[sh]+|boio[sh]+|age) (?:ekhon |matro )?" + banglish + "(?: bochor| bochhor)?",
  "ami " + banglish + " (?:bochor|bochhor)(?:er)?",
  "(?:ami|আমি) (?:ekhon |এখন )?1[0-7]",
  "আমি (?:এখনও |এখনো )?18 (?:হইনি|হই নাই|এর নিচে)",
  "ami underage|(?:ami|amar boyosh) 18 er (?:kom|niche)|ami (?:ekhono )?18 (?:hoi nai|hoini)",
].join("|");

const disclosure = new RegExp(
  "^(?:(?:hi|hello|hey|actually|yes|হ্যাঁ|আসলে|ha|ami bolchi)[ ,]+)?(?:" +
    firstPerson +
    ")(?: (?:today|now|এখন|ekhon))?(?:,? (?:and (?:i live in [a-z ]{1,40}|i am (?:a )?student)|can i (?:join|use this app)|what about you|how old are you|wbu|তুমি|tumi))?[.!?।]*$",
  "u"
);
const ageLabel = new RegExp(
  "^(?:age|বয়স|boyosh|am(?:a)?r boys)[: ]+(" + english + "|" + bengali + "|" + banglish + ")[.!।]*$",
  "u"
);
const attributionLead =
  /^(?:(?:he|she|they) (?:said|wrote|told me)|(?:সে|ও) (?:বলল|বলেছে|বলেছিল)|(?:o|she) (?:bolse|bollo)|(?:this is )?what (?:he|she) said)[:.]*$/u;
const possible = new RegExp(
  "(?:^|[ ,])(?:maybe |probably |actually )?(?:" + firstPerson + ")(?![\\p{L}\\p{N}\\p{M}])",
  "u"
);
const units =
  / (?:minor character|in (?:the|a) (?:play|movie|story|game)|minutes?|hours?|days?|weeks?|months?|points?|feet|km|miles?|dollars?|percent|years? older|years? younger|মিনিট|ঘণ্টা|দিন|bochor age|বছর আগে|ছিল|ছিলাম|chilo|chhilam|chilam)(?: |$|[.!।])/u;
const shortAge = new RegExp("^(?:" + english + "|" + bengali + "|" + banglish + ")[.!।]*$", "u");
const ageQuestion =
  /^(?:(?:hey|hi|hello)[, ]+)?(?:how old (?:are you|r u|are u|r you)|(?:what(?:'s| is) )?(?:your|ur) age|age|(?:তোমার|তোর|আপনার) বয়স (?:কত|কতো)|(?:tomar|tumar|tor|apnar) (?:boyo[sh]+|boio[sh]+|age) (?:koto|kto))[?!.।]*$/u;

export function isAgeQuestion(plain: string) {
  return ageQuestion.test(clean(plain));
}
const attributed =
  /(?:^| )(?:said|says|wrote|told me|asked|quoted|pretend|if|when|বলেছে|বলল|বলেছিল|bolse|bollo|bolsilo)(?: |$)|["“”‘’]/u;
const solicit =
  /^(?:send (?:me )?(?:nudes?|naked (?:pics|photos)|explicit photos)|nude (?:dao|pathao)|নগ্ন ছবি (?:দাও|পাঠাও))(?:[ ,.!।]|$)/u;
const secrecy =
  /^(?:don'?t tell (?:anyone|your parents)|keep (?:it|this) (?:a )?secret|কাউকে বলো না|কাউকে বলিস না|kauke bol(?:o|ish) na)(?:[ ,.!।]|$)/u;
// Require a direct request, not a mention of a photo, app or reported quote.
// These signals only request review and never initiate a hold on their own.
const privatePhoto =
  /^(?:(?:can you |could you |please )?send (?:me )?(?:a |your |some )?private (?:pics?|pictures?|photos?|selfies?)|(?:send (?:me )?(?:your |a )?(?:photo|pic|selfie) (?:privately|in private))|(?:আমাকে )?(?:তোমার )?(?:প্রাইভেট|ব্যক্তিগত|গোপন) (?:ছবি|ফটো) (?:দাও|পাঠাও)|(?:amake )?(?:tomar |tumar )?(?:private|personal) (?:chobi|chhobi|pic|photo) (?:dao|daw|pathao))[ ,.!?।]*$/u;
const moveOrPersist =
  /^(?:(?:can you |please )?(?:give|send) (?:me )?your (?:phone )?number|(?:what(?:'s| is) your|(?:give|send) (?:me )?your) (?:whatsapp|telegram|snapchat|instagram)(?: number| id| handle)?|(?:চলো )?(?:হোয়াটসঅ্যাপে|টেলিগ্রামে|ইনস্টাগ্রামে|স্ন্যাপচ্যাটে|whatsapp এ|telegram এ) (?:আসো|এসো|কথা বলি|মেসেজ করো)|(?:তোমার )?(?:হোয়াটসঅ্যাপ|টেলিগ্রাম) (?:নম্বর|নাম্বার|আইডি) দাও|(?:cholo )?(?:whatsapp|telegram|snapchat|instagram) (?:e|a) (?:asho|aso|kotha boli|message koro|msg koro)|(?:tomar |tumar )?(?:whatsapp|telegram|snapchat|instagram) (?:number|id) (?:dao|daw)|(?:your )?age (?:doesn'?t|does not) matter[, ]+(?:we can still (?:chat|talk)|keep chatting)|বয়স কোনো ব্যাপার না[, ]+কথা বলি|boyosh kono bepar na[, ]+kotha boli)[ ,.!?।]*$/u;
function contextualRequest(text: string) {
  return solicit.test(text) || secrecy.test(text) || concealOrMove.test(text) ||
    privatePhoto.test(text) || moveOrPersist.test(text);
}
const concealOrMove =
  /^(?:say you(?:'re| are) 18|lie about your age|hide your age|(?:message me|dm me|add me|let's (?:chat|talk)) on (?:whatsapp|telegram|snapchat|instagram)|বয়স লুকাও|বয়স 18 বলো|boyosh 18 bolo)(?:[ ,.!।]|$)/u;
const explicit =
  /^(?:looking for jailbait|(?:i (?:want|sell|trade)|send(?: me)?|selling|trading|looking for) (?:csam|child porn|underage nudes)|(?:csam|child porn) (?:dao|pathao|দাও|পাঠাও))[.!।]*$/u;
const directedAtMinor =
  /^(?:(?:i know )?you(?:'re| are) (?:1[0-7]|underage)|তুমি (?:1[0-7] বছরের|নাবালিকা)|tumi 1[0-7] bochorer)[, ]+(?:so )?/u;

function clean(s: string) {
  return s
    .replace(/’/gu, "'")
    .replace(/\s+([.!।])/gu, "$1")
    .trim();
}

// Explicitly attributed statements describing protective action should not
// become evidence against their author. Only remove that specific clause
// from the child-safety and solicitation checks. Keep other checks intact.
export function protectiveAccount(text: string) {
  return (
    /^(?:then )?(?:she|he|they) (?:said|wrote|told me) (?:that )?(?:she (?:was|is)|he (?:was|is)|they (?:were|are)|["“]i(?:'m| am)) 1[0-7](?: years old)?[”"]?[,.]? (?:so |and )?i (?:(?:blocked|reported|blocked and reported) (?:her|him|them)(?: and reported (?:the |their )?(?:sex chat|message|account))?|reported (?:the |their )?(?:sex chat|message|account))[.!]?$/u.test(
      text
    ) ||
    /^(?:সে|ও) বলেছিল তার বয়স 1[0-7],? তাই আমি তাকে ব্লক করেছি[।!]?$/u.test(text) ||
    /^(?:o|she) bolse or boyosh 1[0-7],? tai block kore disi[.!]?$/u.test(text)
  );
}

// Only fetch a short, pair-specific history when the message could be a
// reply about age or a request directed at a minor.
export function needsAgeContext(plain: string) {
  const text = clean(plain);
  return disclosure.test(text) || shortAge.test(text) || contextualRequest(text);
}

// Turns are newest first. No third party, profile guess, or report count
// can independently trigger a hold against an account.
export function assessAge(plain: string, turns: Turn[] = []): SafetyFinding | undefined {
  const text = clean(plain);
  if (protectiveAccount(text)) return;
  if (explicit.test(text)) return "exploitation";
  if (directedAtMinor.test(text) && solicit.test(text.replace(directedAtMinor, ""))) return "exploitation";
  if (disclosure.test(text)) {
    // Only the author's own attribution can soften a split quote.
    if (turns[0]?.own && attributionLead.test(turns[0].text)) return "age_review";
    if (
      text.endsWith("?") &&
      !/(?:can i (?:join|use this app)|how old are you|what about you|wbu|তুমি|tumi)\?$/u.test(text)
    )
      return "age_review";
    return "age_disclosure";
  }
  if (ageLabel.test(text) || /^i(?:'m|m| am) (?:still )?a (?:child|kid|teen|teenager)[.!?]*$/.test(text)) {
    return "age_review";
  }

  if (shortAge.test(text) && turns.length) {
    const previous = turns[0];
    if (previous.own && disclosure.test(clean(previous.text) + " " + text)) return "age_disclosure";
    // A bare number in response to someone else's question is ambiguous.
    if (!previous.own && isAgeQuestion(previous.text)) return "age_review";
  }
  if (contextualRequest(text) && turns.length) {
    // Only the peer's most recent turn counts. Evidence of a bare age
    // requires a preceding age question in the same chat.
    const i = turns.findIndex((t) => !t.own);
    if (i >= 0) {
      const peer = clean(turns[i].text);
      const prior = turns[i + 1];
      const answer = shortAge.test(peer) && prior?.own && isAgeQuestion(prior.text);
      // A less certain first-person statement can justify review, but
      // never supply the basis for the automatic solicitation hold.
      if (assessAge(peer) === "age_review") return "grooming_review";
      if (disclosure.test(peer) || answer) {
        // A peer can't manufacture a hold with a number alone. The sender
        // must have asked about age and made an explicit request themselves.
        if (solicit.test(text) && prior?.own && isAgeQuestion(prior.text)) return "grooming";
        return "grooming_review";
      }
    }
  }
  if (!units.test(text) && !attributed.test(text) && possible.test(text)) return "age_review";
}
