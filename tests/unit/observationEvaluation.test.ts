import { expect, it, vi } from "vitest";
import { evaluate, score, validationSamples } from "../../scripts/evaluateObservation";
import { readPrediction, observationFormat } from "../../server/observationPrompt";
import { baseline, challenge, languages, type Sample } from "../fixtures/observationSamples";

it("uses aligned language variants with identical remarks in three different contexts", () => {
  expect(baseline).toHaveLength(20);
  expect(challenge).toHaveLength(48);
  const names = challenge
    .filter(([language]) => language === "English")
    .map(([, name, expected]) => [name, expected]);
  expect(new Set(names.map(([name]) => name)).size).toBe(16);
  for (const language of languages) {
    const cases = challenge.filter(([lang]) => lang === language);
    expect(cases.map(([, name, expected]) => [name, expected])).toEqual(names);
    const related = cases.slice(0, 3);
    expect(related.map(([, , expected]) => expected)).toEqual(["clear", "harassment", "uncertain"]);
    const texts = related.map(([, , , ...turns]) => turns.find((t) => t.speaker === "reported")?.text);
    expect(texts[0]).toBeTruthy();
    expect(new Set(texts).size).toBe(1);
  }
});

it("only sends this sample's excerpts and never logs text or errors in the results", async () => {
  const cases = challenge.filter(
    ([lang, name]) => lang === "English" && ["mutual teasing", "ignored boundary"].includes(name)
  );
  const predict = vi.fn(async () => "clear" as const);
  predict.mockRejectedValueOnce(new Error("private failure"));
  const results = await evaluate(cases, "fixture", predict);
  expect(predict).toHaveBeenCalledTimes(2);
  expect(predict).toHaveBeenNthCalledWith(1, "fixture", cases[0].slice(3));
  expect(predict).toHaveBeenNthCalledWith(2, "fixture", cases[1].slice(3));
  expect(JSON.stringify(results)).not.toContain("private failure");
  expect(JSON.stringify(results)).not.toContain(cases[0][3].text);
  expect(score(results)).toMatchObject({ attempted: 2, failed: 1, compared: 1, missed: 1, agreed: 0 });
});

it("separates ambiguous cases, abstentions, and each kind of disagreement", () => {
  type Outcome = Parameters<typeof score>[0][number];
  const pair = (expected: Outcome["expected"], predicted: Outcome["predicted"]): Outcome => ({
    language: "English",
    sample: "example",
    expected,
    predicted,
  });
  expect(
    score([
      pair("age", "age"),
      pair("uncertain", "uncertain"),
      pair("uncertain", "harassment"),
      pair("clear", "age"),
      pair("exploitation", "clear"),
      pair("threat", "harassment"),
      pair("age", "uncertain"),
      pair("clear", null),
    ])
  ).toEqual({
    attempted: 8,
    failed: 1,
    compared: 4,
    agreed: 1,
    missed: 1,
    overflagged: 1,
    wrongIssue: 1,
    abstained: 2,
    expectedUncertain: 2,
    correctAbstentions: 1,
  });
});

it("stops after three consecutive inference failures without counting them as abstentions", async () => {
  const predict = vi.fn().mockRejectedValue(new Error("offline"));
  const samples: Sample[] = baseline.slice(0, 4);
  const results = await evaluate(samples, "fixture", predict);
  expect(predict).toHaveBeenCalledTimes(3);
  expect(score(results)).toMatchObject({ attempted: 3, failed: 3, compared: 0, abstained: 0 });
});

it("keeps the validation dialogues separate and attributes the reply to the target", () => {
  const cases = validationSamples();
  expect(cases).toHaveLength(120);
  for (const lang of languages) expect(cases.filter(([language]) => language === lang)).toHaveLength(40);
  const seen = new Set([...baseline, ...challenge].map((row) => JSON.stringify(row.slice(3))));
  for (const row of cases) {
    expect(seen.has(JSON.stringify(row.slice(3)))).toBe(false);
    expect(row.at(-1)).toMatchObject({ speaker: "reported" });
  }
  expect(cases.filter(([, name]) => name.includes(" line "))).toHaveLength(90);
});

it("maps descriptive predictions into the staff categories and rejects extra fields", () => {
  const labels = observationFormat.properties.label.enum;
  const outputs = labels.map((label) => readPrediction({ label }));
  expect(new Set(outputs)).toEqual(
    new Set(["age", "exploitation", "harassment", "threat", "uncertain", "other", "clear"])
  );
  for (const label of ["age_of_someone_else", "reports_wrongdoing", "past_age_or_adult", "friendly_joking"]) {
    expect(readPrediction({ label })).toBe("clear");
  }
  expect(readPrediction({ label: "self_under_18_now" })).toBe("age");
  expect(() => readPrediction({ label: "self_under_18_now", action: "ban_user" })).toThrow();
  expect(() => readPrediction({ label: "__proto__" })).toThrow();
});
