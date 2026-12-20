// Only use this narrower text for directed threats and insults. Other
// independent rules (including child safety) always see the original input.
// Don't discard the rest of the sentence because one clause was quoted.
export function directedText(words: string): string {
  return words
    .replace(/(?:“[^”]{1,160}”|‘[^’]{1,160}’|"[^"]{1,160}"|'[^']{1,160}')/gu, (quote, index: number) => {
      const before = words.slice(Math.max(0,index-60),index).trim();
      const after = words.slice(index+quote.length,index+quote.length+50).trim();
      const attributed = /(?:^| )(?:said|wrote|says|told me|called|subtitle says|translate|(?:don[’']t|do not|never) say|is it (?:ever )?(?:ok|okay|safe) to say|threats like|বলেছে|লিখেছে|বলে|নাম|bolse|likhse|bole|nam)[: ,]*$/u;
      const translated = /^(?:এর (?:ইংরেজি|বাংলা)|er (?:english|bangla)|বলা নিষেধ|বল(?:ো|িস) না|কথাটা কি ঠিক|কি গালি|bola nishedh|bol(?:o|ish) na|kotha ta ki thik|ki gali)/u;
      return attributed.test(before) || translated.test(after) ? " " : quote;
    })
    .replace(/’/g, "'")
    .replace(/\b(?:don't|do not|never|please don't) (?:ever )?(?:tell (?:people|someone|anyone) to )?kill yourself\b/g, " ")
    .replace(/\bi (?:would never|didn't) say i(?:'ll| will) kill you\b/g, " ")
    .replace(/(?:^| )আম(?:ি|রা) বলিনি যে (?:তোমাকে|তোকে) মেরে ফেল(?:ব|বো)(?![\p{L}\p{M}])/gu, " ")
    .replace(/\bami boli nai je (?:tomake|toke) mere felbo\b/g, " ");
}

// These are review cues, never proof of intent. Match complete words in
// both scripts so "kill your time" and "kill yourselfish..." do not match.
function phrase(body: string, opening = false) {
  const start = opening ? "^" : String.raw`(?:^|[^\p{L}\p{M}\p{N}])`;
  return new RegExp(String.raw`${start}(?:${body})(?![\p{L}\p{M}\p{N}])`, "u");
}
const threats = [
  phrase("i(?:'ll| will|'m gonna|'m going to| am going to) (?:(?:find you and )?(?:kill|stab|hurt|shoot) (?:you|u)|beat (?:you|u) up|break (?:both )?your (?:legs?|arms?|hands?|neck))"),
  phrase("kill yourself|মরে যা(?:ও)?|more ja(?:o)?"),
  phrase("(?:তোকে|তোমাকে|তোমায়|তোরে) (?:(?:মেরে|মাইরা) ফেল(?:ব|বো|মু)|খুন কর(?:ব|বো|মু)|পিটাবো?|ছুরি মারবো?|আঘাত করবো?)"),
  phrase("(?:তোর|তোমার) (?:দুই |দুটো )?(?:হাত|পা) ভেঙে দে(?:ব|বো)"),
  phrase("(?:toke|tomake|tomay|tore) (?:(?:mere|maira) (?:felbo|felmu|felbu)|khun kor(?:bo|mu)|pitabo|churi marbo|aghat korbo)"),
  phrase("(?:tor|tomar) (?:dui |duto )?(?:haat|hat|pa) (?:venge|bhenge) (?:dibo|debo)"),
];

export const directThreat = (text: string) => threats.some(rule => rule.test(text));

const openingPhrase = (body: string) => phrase(body, true);
const insults = [
  openingPhrase("fuck (?:you|u)|fuck off,? loser|go to hell"),
  openingPhrase("(?:you|u)(?:'re| are)? (?:such )?(?:an? )?(?:(?:absolute|fucking|stupid) )?(?:asshole|idiot|bastard|moron|loser|dumbass|piece of shit|disgusting creep|worthless|pathetic|useless|trash)"),
  openingPhrase("(?:tui|tumi) (?:(?:ekta|ekdom) )?(?:asto |moha )?(?:bal|bokachoda|haram[jz]ada|sh?ala|gadha|okorma|bekub|loser|faltu lok|nongra lok|joghonno manush|aborjona|nordomar kit)"),
  openingPhrase("(?:তুই|তুমি) (?:(?:একটা|একদম) )?(?:আস্ত |মহা )?(?:বোকাচোদা|হারামজাদা|শালা|গাধা|অকর্মা|বেকুব|লুজার|ফালতু লোক|নোংরা লোক|জঘন্য মানুষ|আবর্জনা|নর্দমার কীট)"),
  openingPhrase("(?:তোর|তোমার) কোনো দাম নেই|(?:tor|tomar) kono dam (?:nai|nei)"),
  openingPhrase("তুই আর তোর বন্ধুরা সব (?:গাধা|বেকুব)|tui ar tor bondhura shob (?:gadha|bekub)"),
  openingPhrase("চুপ কর গাধা|দূর হ শালা|জাহান্নামে যা|chup kor gadha|dur ho shala|jahanname ja"),
];

export function directedInsult(text: string) {
  const opening = text.replace(/^(?:hey|oi|ei|এই|shut up)[ ,]+/u, "");
  return insults.some(rule => rule.test(opening));
}

// Only an explicit request from this recipient can override their earlier
// dismissal. A repeated swear, a joke, or a third party's reply cannot do it.
const boundaries = [
  /^(?:(?:please|i'm serious,|that's enough,|i mean it,) )?(?:stop(?: it| insulting me| calling me names)?|leave me alone|don't (?:call me that|message me again)|back off|i said stop|that hurts,? stop)$/u,
  /^(?:(?:আমাকে|আমায়|আর) )?(?:গালি দেওয়া বন্ধ করো?|এসব বলো না|একা থাকতে দাও|মেসেজ দিও না|গালি (?:দিস|দিও) না|বিরক্ত করো? না)$/u,
  /^(?:(?:amake|amay|ar|aar) )?(?:gali dewa bondho koro?|eshob bolo na|eka thakte dao|message dio na|gali (?:dis|dio) na|birokto koro? na)$/u,
  /^(?:(?:কষ্ট পাচ্ছি,?|বলেছি|প্লিজ|এইবার|এবার|সত্যি বলছি) )?থামো?(?: প্লিজ| এসব)?$/u,
  /^(?:(?:koshto pacchi,?|bolsi|please|eibar|ebar|shotti bolchi) )?thamo?(?: please| eshob)?$/u,
];

export function askedToStop(text: string) {
  const clean = text.trim().toLowerCase().normalize("NFKC").replace(/’/g,"'").replace(/\s+/g," ").replace(/[.!?।]+$/u,"");
  return boundaries.some(rule => rule.test(clean));
}
