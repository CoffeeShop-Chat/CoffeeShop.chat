/**
 * Does one country take up too much of a topic? A keyword count, so it is
 * rough: enough to warn in `npm run trivia:stats`, not to judge one question.
 */

const US_LEAGUES = /\b(?:baseball|MLB|World Series|home runs?|NFL|Super Bowl|quarterbacks?|touchdowns?|American football|NBA|basketball|NHL|Stanley Cup|ice hockey)\b/i;
const US_TERMS = /\b(?:U\.S\.A?|USA|United States|Americans?|Congress|White House|Supreme Court)(?![\w])/;

export function mentionsUS(question: string, answer: string): boolean {
  const text = `${question} ${answer}`;
  return US_LEAGUES.test(text) || US_TERMS.test(text.replace(/\b(?:South|North|Latin|Central) Americans?\b/g, ""));
}

/** Topics where more than `limit` of the questions mention the United States. */
export function lopsidedTopics(
  rows: readonly { interest: string; question: string; correctAnswer: string }[],
  limit = 0.2,
): { interest: string; share: number }[] {
  const topics = new Map<string, { all: number; us: number }>();
  for (const row of rows) {
    const topic = topics.get(row.interest) ?? { all: 0, us: 0 };
    topic.all++;
    if (mentionsUS(row.question, row.correctAnswer)) topic.us++;
    topics.set(row.interest, topic);
  }
  return [...topics]
    .map(([interest, { all, us }]) => ({ interest, share: us / all }))
    .filter(topic => topic.share > limit)
    .sort((a, b) => b.share - a.share);
}
