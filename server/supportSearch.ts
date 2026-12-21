import type { SupportFaqEntry } from "@shared/schema";

const filler = new Set("a an the how do does did i my me you can why what is are it to and or in on of if for with someone please help t s".split(" "));
const words = (text: string) => (text.normalize("NFKC").toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? [])
  .filter(word => word.length > 1 && !filler.has(word));

/** Only a matching topic can nominate an answer. Body matches break ties
 * but cannot nominate an unrelated FAQ on their own. */
export function rankFaqs(query: string, faqs: SupportFaqEntry[]): SupportFaqEntry[] {
  const tokens = words(query);
  if (!tokens.length) return [];
  const terms = new Set(tokens);
  const phrase = " " + tokens.join(" ") + " ";
  return faqs.map(faq => {
    const question = new Set(words(faq.question));
    const answer = new Set(words(faq.answer));
    let score = 0;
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
