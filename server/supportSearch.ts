import type { SupportFaqEntry } from "@shared/schema";

// Bengali (2027-01-02). A question in Bengali script, or in Banglish (Bengali in
// Latin letters), looks at the Bengali answers first; an English one never does.
const BENGALI = /[\u0980-\u09FF]/;
// Common Banglish words that are no English words, so not "chai" or "pari".
const BANGLISH = new Set(("ami amar amake tumi apni kivabe kibhabe kivabhe kemne kemon keno kothay koyta koto kauke chara chhara theke jonno "
  + "kore kora korbo korte korle korben dibo dite deya jabe parbo parchi hobe hocche lagbe bondho kichu khelbo khelte ranna humki dicche dichhe dile").split(" "));

// A Bengali word carries its case at the end: শহর, শহরে, শহরের, শহরটা. Take that
// off, on both sides of the comparison, as long as a word is left.
const ending = new RegExp("(?:টা|টি|গুলো|গুলি)?(?:ের|কে|তে|ে|র|য়)?$".normalize("NFKC"), "u");
function stem(word: string): string {
  if (!BENGALI.test(word)) return word;
  const short = word.replace(ending, "");
  return short.length >= 3 ? short : word;
}

const split = (text: string) => text.normalize("NFKC").toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
const filler = new Set([
  ..."a an the how do does did i my me you can why what is are it to and or in on of if for with someone please help t s".split(" "),
  ...split("কীভাবে কিভাবে কেমনে কেন কি কী আমি আমার আমাকে তুমি আপনি কেমন করব করবো করি করে করা করতে চাই যায় দেওয়া দিতে পারি পারব হবে আজ এই বা ও কেউ মনে হলে হয় দিলে").map(stem),
  ...Array.from(BANGLISH).filter(word => !["chara", "chhara", "bondho", "khelbo", "khelte", "ranna", "humki"].includes(word)), "ki",
]);
const words = (text: string) => split(text).map(stem).filter(word => word.length > 1 && !filler.has(word));

/** True for a question in Bengali script or in Banglish. */
export const wantsBengali = (text: string): boolean => BENGALI.test(text) || split(text).some(word => BANGLISH.has(word));

/** Only a matching topic can nominate an answer. Body matches break ties
 * but cannot nominate an unrelated FAQ on their own. */
export function rankFaqs(query: string, faqs: SupportFaqEntry[]): SupportFaqEntry[] {
  const inBengali = faqs.filter(faq => BENGALI.test(faq.question));
  const inEnglish = faqs.filter(faq => !BENGALI.test(faq.question));
  if (!wantsBengali(query)) return rank(query, inEnglish);
  const found = rank(query, inBengali);
  // A Banglish question often names the topic in English; better that answer than none.
  return found.length > 0 ? found : rank(query, inEnglish);
}

function rank(query: string, faqs: SupportFaqEntry[]): SupportFaqEntry[] {
  // One of the listed questions, word for word: two of them can differ only in filler.
  const asked = split(query).join(" ");
  const tokens = words(query);
  if (!tokens.length) return [];
  const terms = new Set(tokens);
  const phrase = " " + tokens.join(" ") + " ";
  return faqs.map(faq => {
    const question = new Set(words(faq.question));
    const answer = new Set(words(faq.answer));
    let score = split(faq.question).join(" ") === asked ? 1000 : 0;
    for (const keyword of new Set(faq.keywords)) {
      const parts = words(keyword);
      if (parts.length && phrase.includes(" " + parts.join(" ") + " ")) {
        score += parts.length > 1 ? 24 : 10;
      }
    }
    for (const term of terms) if (question.has(term)) score += 5;
    if (score >= 10) {
      for (const term of terms) if (answer.has(term)) score++;
    }
    return { faq, score };
  }).filter(match => match.score >= 10)
    .sort((a, b) => b.score - a.score || a.faq.question.localeCompare(b.faq.question))
    .map(match => match.faq);
}
