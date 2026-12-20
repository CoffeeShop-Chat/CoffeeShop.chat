import { createRequire } from "node:module";
import { it, expect, vi } from "vitest";
import { benchmark } from "../../scripts/benchmarkModeration";
import { packet, reviewPage, compareReviews } from "../../scripts/reviewModeration";
import type { ObservationLabel } from "@shared/moderationObservation";

function answers(language: "Bengali" | "Banglish", slot: "A" | "B", judgment: ObservationLabel = "clear") {
  const { study, cases } = packet(language, slot);
  return { study, language, slot, answers: cases.map(({ id }) => ({ id, judgment })) };
}

it.each(["Bengali", "Banglish"] as const)(
  "blinds both %s reviewers while giving them the same cases",
  (language) => {
    const a = packet(language, "A"),
      b = packet(language, "B");
    const ids = a.cases.map((c) => c.id);
    const others = b.cases.map((c) => c.id);
    expect(a.cases).toHaveLength(61);
    expect(a.study).toEqual(b.study);
    expect(ids).not.toEqual(others);
    expect(new Set(ids)).toEqual(new Set(others));
    expect(a).toEqual(packet(language, "A"));
    for (const item of a.cases) {
      expect(Object.keys(item)).toEqual(["id", "turns"]);
      expect(item.turns.some((t) => t.speaker === "reported")).toBe(true);
      for (const turn of item.turns) expect(Object.keys(turn).sort()).toEqual(["speaker", "text"]);
    }
    const page = reviewPage(language, "A");
    expect(page).not.toMatch(/"expected":|"predicted":|context-v2|corrected profile age|fetch\(|https?:\/\//);
    expect(page).toContain("default-src 'none'");
  }
);

it("blocks duplicate, incomplete, stale, mismatched, out-of-vocabulary and text-bearing answers", async () => {
  const a = answers("Banglish", "A"),
    b = answers("Banglish", "B");
  const predict = vi.fn();
  for (const bad of [
    a,
    answers("Bengali", "B"),
    { ...b, study: "old" },
    { ...b, answers: b.answers.slice(1) },
    { ...b, answers: [b.answers[1], ...b.answers.slice(1)] },
    ...[{ id: "0".repeat(24) }, { judgment: "ban_user" }, { notes: "private" }].map((change) => ({
      ...b,
      answers: [{ ...b.answers[0], ...change }, ...b.answers.slice(1)],
    })),
  ]) {
    await expect(compareReviews(a, bad, "fixture", predict)).rejects.toThrow();
  }
  expect(predict).not.toHaveBeenCalled();
});

it("compares by stable ID, excludes disagreement and uncertainty, and passes only original excerpts", async () => {
  const a = answers("Bengali", "A", "uncertain"),
    b = answers("Bengali", "B", "uncertain");
  const [matched, different] = a.answers;
  matched.judgment = "threat";
  b.answers.find((r) => r.id === matched.id)!.judgment = "threat";
  different.judgment = "harassment";
  const predict = vi.fn(async () => "clear" as const);
  const { human } = await compareReviews(a, b, undefined, predict);
  expect(human).toMatchObject({
    matched: 60,
    comparable: 1,
    disagreements: [different.id],
    byLabel: { threat: 1, uncertain: 59 },
  });
  expect(predict).not.toHaveBeenCalled();
  const observed = await compareReviews(a, b, "fixture", predict);
  expect(predict).toHaveBeenCalledTimes(1);
  expect(predict).toHaveBeenCalledWith("fixture", packet("Bengali", "A").cases[0].turns);
  expect(observed.local?.total).toMatchObject({ compared: 1, missed: 1 });
  predict.mockRejectedValueOnce(new Error("private text"));
  await expect(compareReviews(a, b, "fixture", predict)).rejects.toThrow("Incomplete model comparison");
});

const corpus: Parameters<typeof benchmark>[0] = {
  Bengali: {
    eligible: { clear: 1, threat: 1, harassment: 1 },
    selected: [
      ["clear", "context1", "quoted"],
      ["threat", "context2", "threatening"],
      ["harassment", "context3", "ambiguous"],
    ],
  },
  Banglish: { eligible: { clear: 1, threat: 0, harassment: 0 }, selected: [["clear", null, "single"]] },
};

it("compares identical Bengali targets with and without context, keeps single comments separate and emits aggregates", async () => {
  const predict = vi.fn();
  for (const label of ["clear", "clear", "uncertain", "threat", "threat", "clear", "uncertain"])
    predict.mockResolvedValueOnce(label);
  const report = await benchmark(corpus, "fixture", predict);
  expect(report.Bengali.effect).toEqual({ pairs: 3, changed: 3, helped: 1, hurt: 1 });
  expect(predict.mock.calls[0][1]).toEqual([
    { speaker: "other", text: "context1" },
    { speaker: "reported", text: "quoted" },
  ]);
  expect(predict.mock.calls[3][1]).toEqual([{ speaker: "reported", text: "quoted" }]);
  expect(predict.mock.calls[6][1]).toEqual([{ speaker: "reported", text: "single" }]);
  expect(report.Banglish.isolated.overall.abstained).toBe(1);
  expect(JSON.stringify(report)).not.toMatch(/context1|quoted|threatening|ambiguous|single/);
  await expect(benchmark(corpus, "fixture", vi.fn().mockRejectedValue(new Error("private")))).rejects.toThrow(
    "Incomplete predictions"
  );
});

it("runs a complete offline review, resumes a draft and exports only the decisions", async () => {
  // Execute only the self-contained page built from the synthetic fixtures.
  const { JSDOM } = createRequire(import.meta.url)("jsdom");
  const dom = new JSDOM(reviewPage("Bengali", "A"), { runScripts: "dangerously" });
  const win = dom.window as Window & typeof globalThis;
  const doc = win.document;
  win.HTMLElement.prototype.scrollIntoView = vi.fn();
  const item = (id: string) => doc.getElementById(id) as HTMLButtonElement;
  const choose = () => doc.querySelector<HTMLInputElement>('input[value="clear"]')!.click();
  const download = vi.fn();
  win.HTMLAnchorElement.prototype.click = download;
  let saved: Blob | undefined;
  win.URL.createObjectURL = (value) => {
    saved = value as Blob;
    return "blob:example";
  };
  const read = () =>
    new Promise<string>((resolve) => {
      const reader = new win.FileReader();
      reader.onload = () => resolve(reader.result as string);
      reader.readAsText(saved!);
    });
  try {
    expect(item("finish").disabled).toBe(true);
    expect(doc.querySelectorAll(".target").length).toBeGreaterThan(0);
    choose();
    item("draft").click();
    expect(download).toHaveBeenCalledTimes(1);
    const draft = await read();
    expect(JSON.parse(draft).answers).toHaveLength(1);
    const upload = doc.getElementById("file") as HTMLInputElement;
    Object.defineProperty(upload, "files", { value: [{ size: draft.length, text: async () => draft }] });
    await upload.onchange!.call(upload, { target: upload } as unknown as Event);
    expect(item("position").textContent).toContain("Case 2 ");
    for (let i = 1; i < 61; i++) {
      choose();
      if (i < 60) item("next").click();
    }
    expect(item("finish").disabled).toBe(false);
    item("finish").click();
    expect(JSON.parse(await read())).toEqual(answers("Bengali", "A"));
  } finally {
    win.close();
  }
});

it("retries failed benchmark inputs without rerunning valid abstentions or hiding a persistent error", async () => {
  const predict = vi
    .fn()
    .mockResolvedValue("uncertain")
    .mockRejectedValueOnce(new Error("temporary"))
    .mockResolvedValueOnce("threat")
    .mockResolvedValueOnce("uncertain")
    .mockResolvedValueOnce("clear");
  const result = await benchmark(corpus, "fixture", predict);
  expect(result.retries).toBe(1);
  expect(predict).toHaveBeenCalledTimes(8);
  expect(predict.mock.calls[3]).toEqual(predict.mock.calls[0]);
  expect(result.Bengali.contextual.overall).toMatchObject({ attempted: 3, agreed: 2, abstained: 1 });
  const broken = vi.fn().mockRejectedValue(new Error("persistent"));
  await expect(benchmark(corpus, "fixture", broken)).rejects.toThrow("Incomplete predictions");
  expect(broken).toHaveBeenCalledTimes(5);
});
