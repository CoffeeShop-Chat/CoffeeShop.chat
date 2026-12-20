import { describe, it, expect } from "vitest";
import {
  OPENTDB_CATEGORY_MAP,
  OPENTDB_CATEGORIES,
  THE_TRIVIA_API_CATEGORY_MAP,
} from "../../server/triviaImportCategories";
import { decodeHtmlEntities, hasHtmlEntity } from "../../server/triviaText";
import { createSimilarityIndex, REWORDED_COPY_THRESHOLD } from "../../server/triviaSimilarity";

// Found in the production QC of 2026-12-11: the importers filed whole source
// categories ("General Knowledge", "History", "Society & culture") under
// Philosophy and The Trivia API's general knowledge under Science; the OpenTDB
// decoder knew 14 HTML codes, so "L&ouml;ffel" reached players; and only
// identical wording was caught as a duplicate, so 2,411 reworded copies built up.

describe("importer category maps", () => {
  it("never file general knowledge, society or celebrities anywhere", () => {
    expect(OPENTDB_CATEGORY_MAP["General Knowledge"]).toBeUndefined();
    expect(OPENTDB_CATEGORY_MAP["Celebrities"]).toBeUndefined();
    expect(THE_TRIVIA_API_CATEGORY_MAP["general_knowledge"]).toBeUndefined();
    expect(THE_TRIVIA_API_CATEGORY_MAP["society_and_culture"]).toBeUndefined();
    expect(OPENTDB_CATEGORIES.map((c) => c.name)).not.toContain("General Knowledge");
    expect(OPENTDB_CATEGORIES.map((c) => c.name)).not.toContain("Celebrities");
  });
  it("history goes to Politics, myths stay in Philosophy, maths is Science", () => {
    expect(OPENTDB_CATEGORY_MAP["History"]).toBe("Politics");
    expect(THE_TRIVIA_API_CATEGORY_MAP["history"]).toBe("Politics");
    expect(OPENTDB_CATEGORY_MAP["Mythology"]).toBe("Philosophy");
    expect(OPENTDB_CATEGORY_MAP["Science: Mathematics"]).toBe("Science");
  });
  it("the id list agrees with the name map", () => {
    for (const c of OPENTDB_CATEGORIES) {
      const key = Object.keys(OPENTDB_CATEGORY_MAP).find((k) => k.endsWith(c.name));
      expect(key, c.name).toBeTruthy();
      expect(OPENTDB_CATEGORY_MAP[key!], c.name).toBe(c.interest);
    }
  });
});

describe("decodeHtmlEntities", () => {
  it("decodes accented letters, numeric codes and the usual punctuation", () => {
    expect(decodeHtmlEntities("L&ouml;ffel")).toBe("Löffel");
    expect(decodeHtmlEntities("Ess&shy;st&auml;bchen")).toBe("Ess­stäbchen");
    expect(decodeHtmlEntities("P&oacute;land &amp; Medell&iacute;n")).toBe("Póland & Medellín");
    expect(decodeHtmlEntities("&quot;Hi&quot; &#039;x&#039; &#x41;&#66;")).toBe("\"Hi\" 'x' AB");
    expect(decodeHtmlEntities("Ren&eacute; &Eacute;cole &ccedil;a &ntilde; &szlig;")).toBe("René École ça ñ ß");
  });
  it("leaves text without codes alone", () => {
    expect(decodeHtmlEntities("Fish & chips; 5 > 3")).toBe("Fish & chips; 5 > 3");
  });
  it("hasHtmlEntity finds what is still encoded, so the question can be refused", () => {
    expect(hasHtmlEntity("caf&eacute;")).toBe(true);
    expect(hasHtmlEntity("&#233;")).toBe(true);
    expect(hasHtmlEntity(decodeHtmlEntities("caf&eacute;"))).toBe(false);
    expect(hasHtmlEntity("&unknownthing;")).toBe(true);
    expect(hasHtmlEntity("Fish & chips; ok")).toBe(false);
  });
});

describe("reworded copies", () => {
  const pool = [
    { interest: "Art", question: "Which Spanish artist painted 'Guernica'?", correctAnswer: "Pablo Picasso" },
    { interest: "Art", question: "Which artist created the Campbell's Soup Cans series?", correctAnswer: "Andy Warhol" },
    { interest: "Food", question: "What type of pasta is rigatoni?", correctAnswer: "Tubular pasta" },
    { interest: "Sports", question: "Which country won the 1958 FIFA World Cup, hosted in Sweden?", correctAnswer: "Brazil" },
    { interest: "Science", question: "What gas do plants absorb from the air during photosynthesis?", correctAnswer: "Carbon dioxide" },
    { interest: "Music", question: "Which band recorded 'Bohemian Rhapsody'?", correctAnswer: "Queen" },
    { interest: "Gaming", question: "What is the name of the princess Mario rescues?", correctAnswer: "Peach" },
    { interest: "Travel", question: "What is the capital of Australia?", correctAnswer: "Canberra" },
  ];
  // A real pool is thousands of questions, where words like "artist", "painted"
  // and "country" are common and weigh little. Filler gives the test pool that shape.
  const filler = Array.from({ length: 60 }, (_, i) => ({
    interest: "Filler",
    question: `Which artist painter painted created country type famous Spanish won hosted world cup village what gas air ${i}?`,
    correctAnswer: `x${i}`,
  }));
  const index = () => createSimilarityIndex([...pool, ...filler]);

  it("the threshold is the one the 2026-12-11 clean-up used", () => {
    expect(REWORDED_COPY_THRESHOLD).toBe(0.7);
  });
  it("finds a reworded copy with the same answer in the same category", () => {
    const hit = index().findCopy({ interest: "Art", question: 'Which famous Spanish painter created "Guernica"?', correctAnswer: "pablo picasso " });
    expect(hit?.question).toBe("Which Spanish artist painted 'Guernica'?");
    expect(index().findCopy({ interest: "Science", question: "What gas do plants absorb from the atmosphere during photosynthesis?", correctAnswer: "Carbon dioxide" })).not.toBeNull();
    expect(index().findCopy({ interest: "Art", question: "Which artist is known for painting Campbell's Soup Cans?", correctAnswer: "Andy Warhol" })).not.toBeNull();
  });
  it("does not merge different facts that share an answer or most words", () => {
    expect(index().findCopy({ interest: "Food", question: "What type of pasta is cannelloni?", correctAnswer: "Tubular pasta" })).toBeNull();
    expect(index().findCopy({ interest: "Sports", question: "Which country hosted the 2014 FIFA World Cup?", correctAnswer: "Brazil" })).toBeNull();
  });
  it("needs the same answer and the same category", () => {
    expect(index().findCopy({ interest: "Art", question: "Which Spanish artist painted 'Guernica'?", correctAnswer: "Joan Miró" })).toBeNull();
    expect(index().findCopy({ interest: "Politics", question: "Which Spanish artist painted 'Guernica'?", correctAnswer: "Pablo Picasso" })).toBeNull();
  });
  it("matches answers worded differently: brackets, articles, a shorter form of the name", () => {
    const idx = createSimilarityIndex([
      ...pool,
      ...filler,
      { interest: "Fitness", question: "Which muscle group does a squat primarily target?", correctAnswer: "Legs (quadriceps and glutes)" },
    ]);
    expect(idx.findCopy({ interest: "Fitness", question: "What muscle group do squats primarily target?", correctAnswer: "Legs" })).not.toBeNull();
    expect(idx.findCopy({ interest: "Art", question: "Which Spanish artist painted 'Guernica'?", correctAnswer: "Picasso" })).not.toBeNull();
    expect(idx.findCopy({ interest: "Music", question: "Which band recorded the song 'Bohemian Rhapsody'?", correctAnswer: "The band Queen" })).not.toBeNull();
    expect(idx.findCopy({ interest: "Gaming", question: "What is the name of the princess that Mario rescues?", correctAnswer: "Princess Peach" })).not.toBeNull();
  });
  it("still keeps apart near-identical questions whose answers differ", () => {
    const idx = createSimilarityIndex([
      ...filler,
      { interest: "Science", question: "Which sense organ is used for seeing?", correctAnswer: "Eyes" },
    ]);
    expect(idx.findCopy({ interest: "Science", question: "Which sense organ is used for hearing?", correctAnswer: "Ears" })).toBeNull();
    expect(idx.findCopy({ interest: "Art", question: "Which Spanish artist painted 'Guernica'?", correctAnswer: "Pablo Neruda" })).toBeNull();
  });
  it("questions added to the index are caught too (copies inside one batch)", () => {
    const idx = index();
    const first = { interest: "Anime", question: "In 'Naruto', what is the name of the village where Naruto lives?", correctAnswer: "Konoha" };
    expect(idx.findCopy(first)).toBeNull();
    idx.add(first);
    expect(idx.findCopy({ interest: "Anime", question: "In 'Naruto', what is the village where Naruto lives called?", correctAnswer: "Konoha" })).not.toBeNull();
  });
});
