/**
 * Catches reworded copies of trivia questions, which the exact-text
 * `normalized_hash` cannot: "Which Spanish artist painted 'Guernica'?" and
 * "Which famous Spanish painter created 'Guernica'?" are one fact. The
 * production QC of 2026-12-11 found 2,411 such copies (23 Picasso questions
 * were three facts).
 *
 * Two questions are copies when they are in the same interest, have the same
 * correct answer (case and outer spaces ignored), and their wording is close by
 * TF-IDF cosine. Rare words ('Guernica', 'rigatoni') weigh far more than common
 * ones, so "What type of pasta is rigatoni?" and "...cannelloni?" stay apart.
 * The threshold is the one used and hand-checked in that clean-up (0.6 merged
 * different facts, such as two different World Cups won and hosted by Brazil).
 *
 * Pure: no database. Build an index from the existing pool once, check each
 * candidate, and add the accepted ones so copies within one batch are caught.
 * Pinned by tests/unit/triviaImportQuality.test.ts.
 */

export const REWORDED_COPY_THRESHOLD = 0.7;

export interface SimilarityQuestion {
  interest: string;
  question: string;
  correctAnswer: string;
}

const STOP = new Set(
  (
    'the a an of in to and is was were which what who whom whose for on by with as at from that this these those ' +
    'it its are be been being known famous well most often called name named does do did has have had one first ' +
    'into than then also commonly usually typically generally widely considered'
  ).split(' '),
);

function tokens(text: string): string[] {
  // Quote marks around a word and a possessive 's are not part of it:
  // 'Guernica' and "Guernica" match, and so do "Nintendo's" and "Nintendo".
  return (text.toLowerCase().match(/[a-z0-9']+/g) ?? [])
    .map((w) => w.replace(/^'+|'+$/g, '').replace(/'s$/, ''))
    .filter((w) => w.length > 1 && !STOP.has(w));
}

const groupKey = (q: SimilarityQuestion) => `${q.interest}\u0000${q.correctAnswer.trim().toLowerCase()}`;

export interface SimilarityIndex {
  /** The existing question this one is a reworded copy of, or null. */
  findCopy(candidate: SimilarityQuestion): SimilarityQuestion | null;
  /** Count an accepted question, so later candidates are checked against it. */
  add(question: SimilarityQuestion): void;
}

export function createSimilarityIndex(pool: SimilarityQuestion[], threshold = REWORDED_COPY_THRESHOLD): SimilarityIndex {
  // Word rarity is measured once, over the pool the index starts from.
  const df = new Map<string, number>();
  for (const q of pool) for (const w of new Set(tokens(q.question))) df.set(w, (df.get(w) ?? 0) + 1);
  const n = Math.max(pool.length, 1);
  const idf = (w: string) => Math.log(n / (1 + (df.get(w) ?? 0))) + 1;

  const vector = (text: string): Map<string, number> => {
    const tf = new Map<string, number>();
    for (const w of tokens(text)) tf.set(w, (tf.get(w) ?? 0) + 1);
    const v = new Map<string, number>();
    let norm = 0;
    for (const [w, c] of tf) {
      const x = c * idf(w);
      v.set(w, x);
      norm += x * x;
    }
    norm = Math.sqrt(norm) || 1;
    for (const [w, x] of v) v.set(w, x / norm);
    return v;
  };
  const cosine = (a: Map<string, number>, b: Map<string, number>) => {
    let s = 0;
    for (const [w, x] of a) s += x * (b.get(w) ?? 0);
    return s;
  };

  const groups = new Map<string, Array<{ q: SimilarityQuestion; v: Map<string, number> }>>();
  const add = (q: SimilarityQuestion) => {
    const key = groupKey(q);
    const list = groups.get(key) ?? [];
    list.push({ q, v: vector(q.question) });
    groups.set(key, list);
  };
  pool.forEach(add);

  return {
    findCopy(candidate) {
      const list = groups.get(groupKey(candidate));
      if (!list) return null;
      const v = vector(candidate.question);
      for (const item of list) if (cosine(v, item.v) >= threshold) return item.q;
      return null;
    },
    add,
  };
}
