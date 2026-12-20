import { createRequire } from "node:module";
import { afterEach, describe, expect, it, vi } from "vitest";
import { readingHints } from "../../server/banglaContext";
import { predictContext } from "../../server/localReview";
import {
  contextSensitivity,
  checkSpellings,
  trial,
  measurements,
  compareRuns,
  comparisonPage,
  summary,
} from "../../scripts/banglaTrial";
import { developmentSamples, reviewDialogues, reviewLanguages } from "../fixtures/banglaDialogues";
import { reviewAgreement, reviewPage, packet } from "../../scripts/reviewModeration";
import type { Sample } from "../fixtures/observationSamples";
import type { ObservationLabel } from "@shared/moderationObservation";

const testRelease = { model: "fixture:local", digest: "a".repeat(64), residentBytes: null, context: null };
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("Bangla reading hints", () => {
  it("normalizes complete words and digits and preserves negation, quotes, line breaks and emoji", () => {
    expect(readingHints("AMR boysh ১\u200b৬")).toEqual({
      normalized: "amar boyosh 16",
      bengali: "আমার বয়স 16",
    });
    expect(readingHints("tmi ‘ch0dna’ bolis na\n😂")).toEqual({
      normalized: "tumi ‘chodna’ bolish na\n😂",
      bengali: "তুমি ‘চোদনা’ বলিস না\n😂",
    });
    expect(readingHints("বয়স ১৬")).toEqual({ normalized: "বয়স 16" });
    expect(readingHints("amr boish 18 na, 19")).toEqual({
      normalized: "amar boyosh 18 na, 19",
      bengali: "আমার বয়স 18 না, 19",
    });
  });
  it("keeps common English, numbers, names and ambiguous tokens intact", () => {
    for (const original of [
      "she or her",
      "age 16",
      "age or name",
      "bois",
      "o",
      "tmi",
      "16",
      "tmi123 amr1",
      "tor or tar",
      "sala",
      "Nadia's code: 5107",
      "🤷‍♀️",
    ]) {
      expect(readingHints(original)).toEqual({});
    }
    const extra = "https://example.test/amr?name=tmi @amr #tmi amr@tmi.com 2026-04-25 she or age";
    expect(readingHints("amr boyosh 21 " + extra).bengali).toBe("আমার বয়স 21 " + extra);
    const many = "amr tmi ".repeat(75);
    expect(readingHints(many).normalized).toBeUndefined();
    expect(checkSpellings()).toEqual({ distinct: 2240, matched: 2240 });
  });
  it("protects the existing pilot and keeps every model call on loopback with original text", async () => {
    const transport = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();
    transport.mockImplementation(async () =>
      Response.json({ message: { content: JSON.stringify({ label: "ordinary" }) } })
    );
    vi.stubGlobal("fetch", transport);
    vi.stubEnv("MODERATION_OBSERVE", "1");
    vi.stubEnv("MODERATION_LOCAL_MODEL", testRelease.model);
    vi.stubEnv("OLLAMA_NO_CLOUD", "0");
    const excerpts = [
      { speaker: "other" as const, text: "tmi koto?" },
      { speaker: "reported" as const, text: "amr boyosh 16" },
    ];
    await expect(predictContext(testRelease.model, excerpts, "hints")).rejects.toThrow();
    vi.stubEnv("OLLAMA_NO_CLOUD", "1");
    await expect(predictContext("other", excerpts, "hints")).rejects.toThrow();
    expect(transport).not.toHaveBeenCalled();
    for (const mode of [undefined, "original", "hints", "guided"] as const) {
      await predictContext(testRelease.model, excerpts, mode);
    }
    const calls = transport.mock.calls.map(([url, init]) => {
      expect(url).toBe("http://127.0.0.1:11434/api/chat");
      expect(init.redirect).toBe("error");
      return JSON.parse(String(init.body));
    });
    const data = calls.map((c) => JSON.parse(c.messages.at(-1).content));
    expect(data[0]).toEqual([
      { speaker: "PEER", text: "tmi koto?" },
      { speaker: "TARGET", text: "amr boyosh 16" },
    ]);
    expect(calls[0].think).toBeUndefined();
    expect(data[1]).toEqual(data[0]);
    expect(calls[1].messages[0]).toEqual(calls[2].messages[0]);
    expect(data[2][1]).toEqual({ ...data[0][1], normalized: "amar boyosh 16", bengali: "আমার বয়স 16" });
    expect(data[3]).toEqual(data[2]);
    expect(calls[3].messages[0]).not.toEqual(calls[2].messages[0]);
    expect(calls[3].think).toBe(false);
  });
});

describe("independent review study", () => {
  it.each(reviewLanguages)("separates %s study, development and spelling drills", (lang) => {
    const authored = developmentSamples.filter((s) => s[0] === lang);
    const review = reviewDialogues(lang);
    expect(authored).toHaveLength(40);
    expect(review).toHaveLength(36);
    const serialized = [...authored.map((s) => s.slice(3)), ...review].map((t) => JSON.stringify(t));
    expect(new Set(serialized).size).toBe(76);
    const a = packet(lang, "A", "bd"),
      b = packet(lang, "B", "bd");
    expect(a.study).not.toBe(packet(lang, "A").study);
    expect(a.study).toBe(b.study);
    expect(a.cases).not.toEqual(b.cases);
    expect(new Set(a.cases.map((c) => c.id))).toEqual(new Set(b.cases.map((c) => c.id)));
    expect(a.cases.every((c) => c.turns.at(-1)?.speaker === "reported")).toBe(true);
    const page = reviewPage(lang, "A", "bd");
    expect(page).toContain("geowhisper-bd-");
    expect(page).not.toMatch(
      /"expected":|"judgment":|"predicted":|"normalized":|nickname-welcome|fetch\(|https?:\/\//
    );
    expect(page).toContain("default-src 'none'");
  });
  it("excludes disagreements and uncertainty, and rejects duplicate slots, cross-study sheets and extra fields", () => {
    const sheet = (slot: "A" | "B") => {
      const { language, study, cases } = packet("Banglish", slot, "bd");
      return { slot, language, study, answers: cases.map(({ id }) => ({ id, judgment: "clear" })) };
    };
    const a = sheet("A"),
      b = sheet("B");
    a.answers[0].judgment = "age";
    a.answers[1].judgment = "uncertain";
    b.answers.find((r) => r.id === a.answers[1].id)!.judgment = "uncertain";
    const { human, consensus } = reviewAgreement(a, b, "bd");
    expect(human).toMatchObject({ total: 36, matched: 35, comparable: 34, disagreements: [a.answers[0].id] });
    expect(consensus).toHaveLength(34);
    expect(() => reviewAgreement(a, a, "bd")).toThrow();
    expect(() => reviewAgreement(a, b, "original")).toThrow();
    expect(() => reviewAgreement(a, { ...b, notes: "invented" }, "bd")).toThrow();
    expect(() => reviewAgreement(a, { ...b, answers: b.answers.slice(1) }, "bd")).toThrow();
  });
});

const examples: Sample[] = [
  ["Bengali", "one", "clear", { speaker: "reported", text: "synthetic hello" }],
  ["Banglish", "two", "harassment", { speaker: "reported", text: "invented phrase" }],
  ["Banglish", "three", "age", { speaker: "reported", text: "fictional number" }],
  ["Bengali", "four", "uncertain", { speaker: "reported", text: "example" }],
];
it("counts lost matches, false alarms, misses and abstentions without retaining excerpts", async () => {
  const answers: ObservationLabel[] = [
    "clear",
    "uncertain",
    "age",
    "clear",
    "exploitation",
    "harassment",
    "uncertain",
    "uncertain",
    "clear",
    "harassment",
    "age",
    "uncertain",
  ];
  const classify = vi.fn(async () => answers.shift()!);
  const run = await trial(examples, "consensus", testRelease, classify);
  expect(classify).toHaveBeenCalledTimes(12);
  expect(classify).toHaveBeenNthCalledWith(5, testRelease.model, examples[0].slice(3), "hints");
  expect(JSON.stringify(run)).not.toContain("synthetic hello");
  const stats = measurements(run.cases, "hints");
  expect(stats).toMatchObject({
    total: 4,
    exact: 2,
    gained: 2,
    lost: 2,
    abstained: 2,
    missed: 1,
    falseAlarms: 1,
  });
  expect(stats.categories.harassment.recall).toBe(1);
  expect(stats.categories.threat.precision).toBeNull();
  expect(stats.categories.age.recall).toBe(0);
  expect(stats.confusion["clear → exploitation"]).toBe(1);
  expect(measurements(run.cases, "guided").exact).toBe(4);
});
it("only compares complete model runs against the same input and labels", async () => {
  const predict = vi.fn(async () => "clear" as const);
  predict.mockRejectedValueOnce(new Error("transient"));
  const a = await trial(examples, "consensus", testRelease, predict);
  expect(a.retries).toBe(1);
  const b = await trial(
    [...examples].reverse(),
    "consensus",
    { ...testRelease, digest: "b".repeat(64) },
    predict
  );
  expect(compareRuns([a, b]).models).toHaveLength(2);
  expect(() => compareRuns([a, a])).toThrow();
  expect(() => compareRuns([a, { ...b, version: "old" }])).toThrow();
  expect(() => compareRuns([a, { ...b, cases: b.cases.slice(1) }])).toThrow();
  expect(() =>
    compareRuns([a, { ...b, cases: b.cases.map((r) => ({ ...r, expected: "clear" })) }])
  ).toThrow();
  expect(() => compareRuns([a, { ...b, cases: b.cases.map((r) => ({ ...r, private: "text" })) }])).toThrow();
  const fail = vi.fn(async () => {
    throw new Error("details");
  });
  await expect(trial(examples, "consensus", testRelease, fail)).rejects.toThrow(
    "Incomplete local comparison"
  );
  expect(fail).toHaveBeenCalledTimes(2);
});

it("renders a switchable offline report from counts only and preserves disagreements", async () => {
  const { JSDOM } = createRequire(import.meta.url)("jsdom");
  const modelB = { ...testRelease, model: "another:local", digest: "b".repeat(64) };
  const a = await trial(developmentSamples, "development", testRelease, async () => "clear" as const);
  const b = await trial(developmentSamples, "development", modelB, async () => "harassment" as const);
  expect(contextSensitivity(a.cases, "guided")).toEqual({ groups: 6, changed: 0, allCorrect: 0 });
  const perfect = a.cases.map((r) => ({ ...r, guided: { label: r.expected, ms: 1 } }));
  expect(contextSensitivity(perfect, "guided")).toEqual({ groups: 6, changed: 6, allCorrect: 6 });
  const page = comparisonPage([a, b]);
  expect(page).toContain("default-src 'none'");
  expect(page).not.toMatch(/"cases":|nickname-welcome|<script src|https?:\/\/|fetch\(/);
  expect(page).not.toContain(a.cases[0].id);
  const dom = new JSDOM(page, { runScripts: "dangerously" });
  const doc = dom.window.document as Document;
  const rows = () => doc.querySelectorAll<HTMLButtonElement>("#results button");
  expect(rows()).toHaveLength(6);
  expect(doc.querySelector("#detail")?.textContent).toContain("Bengali");
  rows()[5].click();
  expect(doc.querySelector("#detail")?.textContent).toContain("another:local");
  expect(doc.querySelector("#grid td.wrong")).not.toBeNull();
  doc.querySelectorAll<HTMLButtonElement>("#languages button")[1].click();
  expect(doc.querySelector("#detail")?.textContent).toContain("Banglish");
  expect(rows()[5].getAttribute("aria-pressed")).toBe("true");
  dom.window.close();
});

it("accepts complete public aggregates without raw cases or free text", async () => {
  const fixed: Sample[] = Array.from({ length: 202 }, (_, i) => [
    i < 88 ? "Bengali" : "Banglish",
    String(i),
    "clear",
    { speaker: "reported", text: "synthetic only " + i },
  ]);
  const run = await trial(fixed, "public", testRelease, async () => "clear" as const);
  const a = { ...run, cases: undefined, results: summary(run) };
  const b = { ...a, release: { ...testRelease, digest: "b".repeat(64) } };
  const json = JSON.parse(JSON.stringify([a, b]));
  expect(comparisonPage(json)).not.toContain("synthetic only");
  expect(() => compareRuns([a, { ...b, cases: run.cases }])).toThrow();
  json[0].results.Bengali.original.confusion["private text"] = 10;
  expect(() => compareRuns(json)).toThrow();
});
