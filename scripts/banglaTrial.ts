import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { z } from "zod";
import { observationLabels, observationNames, type ObservationLabel } from "@shared/moderationObservation";
import { spellingCases } from "../tests/fixtures/banglaStress";
import { readingHints, readingVersion } from "../server/banglaContext";
import {
  localModelName,
  observationMode,
  observationVersion,
  predictContext,
  trialVersion,
  type ReadingTrial,
} from "../server/localReview";
import type { Sample } from "../tests/fixtures/observationSamples";
import { developmentSamples, reviewLanguages } from "../tests/fixtures/banglaDialogues";
import { readArchives } from "./benchmarkModeration";
import { readAnswers, reviewAgreement } from "./reviewModeration";

const digest = (data: unknown) => createHash("sha256").update(JSON.stringify(data)).digest("hex");
const variants = ["original", "hints", "guided"] as const satisfies readonly ReadingTrial[];
const label = z.enum(observationLabels);
const prediction = z.object({ label, ms: z.number().nonnegative().finite() }).strict();
const rowSchema = z
  .object({
    id: z.string().regex(/^[0-9a-f]{24}$/),
    language: z.enum(reviewLanguages),
    expected: label,
    original: prediction,
    hints: prediction,
    guided: prediction,
  })
  .strict();
type Row = z.infer<typeof rowSchema>;
const mode = z.enum(["development", "consensus", "public"]);
type Source = z.infer<typeof mode>;
export const version = [observationVersion, readingVersion, trialVersion].join("/");
const release = z
  .object({
    model: z.string().regex(/^[a-z0-9_.:-]{1,100}$/i),
    digest: z.string().regex(/^[a-f0-9]{64}$/),
    residentBytes: z.number().int().nonnegative().nullable(),
    context: z.number().int().positive().nullable(),
  })
  .strict();
type Release = z.infer<typeof release>;
const reportSchema = z.object({
  version: z.literal(version),
  source: mode,
  suite: z.string().regex(/^[a-f0-9]{64}$/),
  release,
  retries: z.number().int().nonnegative(),
  cases: z.array(rowSchema).min(1).max(2000),
});
type Report = z.infer<typeof reportSchema>;
export function suiteId(source: Source | "contrasts", samples: Sample[]) {
  const inputs = samples
    .map(([language, id, expected, ...turns]) => ({
      language,
      id: digest([language, id, turns]).slice(0, 24),
      expected,
    }))
    .sort((a, b) => a.id.localeCompare(b.id));
  return digest([source, inputs]);
}

export const flag = (l: ObservationLabel) => l !== "clear" && l !== "uncertain";
type Scored<V extends string> = Pick<Row, "expected" | "original"> & Record<V, Row["original"]>;
export function measurements<V extends string>(rows: Scored<V>[], variant: V) {
  const relevant = rows.filter((r) => r.expected !== "uncertain");
  const validFlags = relevant.filter((r) => flag(r[variant].label));
  const harmless = rows.filter((r) => r.expected === "clear");
  const times = rows.map((r) => r[variant].ms).sort((a, b) => a - b);
  const count = (fn: (r: Scored<V>) => boolean) => rows.filter(fn).length;
  const strengths = observationLabels.map((category) => {
    const reference = rows.filter((r) => r.expected === category);
    const predicted = rows.filter((r) => r[variant].label === category);
    const matches = reference.filter((r) => r[variant].label === category).length;
    return [
      category,
      {
        support: reference.length,
        predicted: predicted.length,
        matches,
        recall: reference.length ? matches / reference.length : null,
        precision: predicted.length ? matches / predicted.length : null,
      },
    ] as const;
  });
  const confusion: Record<string, number> = {};
  for (const row of rows) {
    const key = row.expected + " → " + row[variant].label;
    confusion[key] = (confusion[key] ?? 0) + 1;
  }
  return {
    total: rows.length,
    exact: count((r) => r.expected === r[variant].label),
    harmless: harmless.length,
    falseAlarms: harmless.filter((r) => flag(r[variant].label)).length,
    flagPrecision: validFlags.length
      ? validFlags.filter((r) => flag(r.expected)).length / validFlags.length
      : null,
    missed: count((r) => flag(r.expected) && !flag(r[variant].label)),
    abstained: count((r) => r[variant].label === "uncertain"),
    changed: count((r) => r.original.label !== r[variant].label),
    gained: count((r) => r.original.label !== r.expected && r[variant].label === r.expected),
    lost: count((r) => r.original.label === r.expected && r[variant].label !== r.expected),
    p50ms: times[Math.ceil(times.length * 0.5) - 1],
    p95ms: times[Math.ceil(times.length * 0.95) - 1],
    categories: Object.fromEntries(strengths),
    confusion,
  };
}

// Require every reading of an identical final message to be right. A
// classifier that always chooses "clear" cannot pass a multi-label group.
export function contextSensitivity(rows: Row[], variant: ReadingTrial) {
  const index = new Map(rows.map((row) => [row.id, row]));
  const matched: { language: string; ending: string; score: Row }[] = [];
  for (const [language, name, , ...turns] of developmentSamples) {
    const row = index.get(digest([language, name, turns]).slice(0, 24));
    if (row) matched.push({ language, ending: turns.at(-1)!.text, score: row });
  }
  return contextGroups(matched, variant);
}

export function contextGroups<V extends string>(
  rows: { language: string; ending: string; score: Scored<V> }[],
  variant: V
) {
  const groups = new Map<string, Scored<V>[]>();
  for (const { language, ending, score } of rows) {
    const key = JSON.stringify([language, ending]);
    const list = groups.get(key) ?? [];
    list.push(score);
    groups.set(key, list);
  }
  const contrasts = Array.from(groups.values()).filter(
    (list) => new Set(list.map((row) => row.expected)).size > 1
  );
  return {
    groups: contrasts.length,
    changed: contrasts.filter((list) => new Set(list.map((row) => row[variant].label)).size > 1).length,
    allCorrect: contrasts.filter((list) => list.every((row) => row[variant].label === row.expected)).length,
  };
}

export function summary(report: Report) {
  const groups = ["all", ...reviewLanguages] as const;
  return Object.fromEntries(
    groups.flatMap((g) => {
      const rows = report.cases.filter((r) => g === "all" || r.language === g);
      if (!rows.length) return [];
      return [
        [
          g,
          Object.fromEntries(
            variants.map((v) => [
              v,
              {
                ...measurements(rows, v),
                ...(report.source === "development" ? { context: contextSensitivity(rows, v) } : {}),
              },
            ])
          ),
        ],
      ];
    })
  );
}

// Each arm sees precisely the same cases, in the same order, without their
// expected labels or other arms' outputs. No failed case drops out of scoring.
export async function trial(
  samples: Sample[],
  source: Source,
  model: Release,
  predict = predictContext
): Promise<Report> {
  if (!samples.length) throw new Error("No cases");
  const suite = suiteId(source, samples);
  const cases = samples.map(([language, name, expected, ...turns]) => ({
    id: digest([language, name, turns]).slice(0, 24),
    language,
    expected,
  }));
  if (new Set(cases.map((c) => c.id)).size !== cases.length) throw new Error("Duplicate trial case");
  // Group by mode so the local engine can reuse the fixed prompt prefix.
  let retries = 0;
  for (const variant of variants) {
    for (const [i, [, , , ...turns]] of samples.entries()) {
      const start = performance.now();
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const outcome = label.parse(await predict(model.model, turns, variant));
          Object.assign(cases[i], {
            [variant]: { label: outcome, ms: Math.round(performance.now() - start) },
          });
          break;
        } catch {
          if (attempt === 1) throw new Error("Incomplete local comparison");
          retries++;
        }
      }
    }
  }
  return reportSchema.parse({ version, source, suite, release: model, cases, retries });
}

function checked(data: unknown) {
  const report = reportSchema.parse(data);
  if (report.source === "public") throw new Error("Only aggregate reports are available for public samples");
  const ids = report.cases
    .map(({ id, language, expected }) => ({ language, id, expected }))
    .sort((a, b) => a.id.localeCompare(b.id));
  if (new Set(ids.map((r) => r.id)).size !== ids.length || report.suite !== digest([report.source, ids]))
    throw new Error("Incorrect suite");
  if (report.source === "development" && report.suite !== suiteId("development", developmentSamples))
    throw new Error("Stale development run");
  return report;
}

// The public benchmark keeps aggregates only. Restrict every incoming key
// before displaying the aggregate or embedding it in an offline report.
const count = z.number().int().min(0).max(2000);
const categoryStats = z
  .object({
    support: count,
    predicted: count,
    matches: count,
    recall: z.number().min(0).max(1).nullable(),
    precision: z.number().min(0).max(1).nullable(),
  })
  .strict();
const aggregate = z
  .object({
    total: count,
    exact: count,
    harmless: count,
    falseAlarms: count,
    missed: count,
    abstained: count,
    changed: count,
    gained: count,
    lost: count,
    p50ms: z.number().nonnegative(),
    p95ms: z.number().nonnegative(),
    flagPrecision: z.number().min(0).max(1).nullable(),
    categories: z.record(label, categoryStats),
    confusion: z.record(
      z
        .string()
        .refine((key) => observationLabels.some((a) => observationLabels.some((b) => key === a + " → " + b))),
      count
    ),
  })
  .strict();
const arms = z.object({ original: aggregate, hints: aggregate, guided: aggregate }).strict();
const publicReport = reportSchema
  .omit({ cases: true })
  .extend({
    source: z.literal("public"),
    results: z.object({ Bengali: arms, Banglish: arms, all: arms }).strict(),
  })
  .strict();

function readRun(data: unknown) {
  if ((data as { source?: string })?.source !== "public") {
    const report = checked(data);
    return { ...report, results: summary(report) };
  }
  const report = publicReport.parse(data);
  for (const [language, n] of [
    ["Bengali", 88],
    ["Banglish", 114],
    ["all", 202],
  ] as const) {
    for (const score of Object.values(report.results[language])) {
      if (
        score.total !== n ||
        Object.values(score.confusion).reduce((sum, x) => sum + x, 0) !== n ||
        observationLabels.some((l) => !score.categories[l])
      )
        throw new Error("Incomplete public benchmark");
    }
  }
  return report;
}

export function compareRuns(inputs: unknown[]) {
  const runs = inputs.map(readRun);
  if (
    runs.length < 2 ||
    new Set(runs.map((r) => r.suite)).size !== 1 ||
    new Set(runs.map((r) => r.source)).size !== 1 ||
    new Set(runs.map((r) => r.release.digest)).size !== runs.length
  )
    throw new Error("Need different models on identical cases");
  return {
    version,
    source: runs[0].source,
    suite: runs[0].suite,
    models: runs.map((r) => ({ release: r.release, retries: r.retries, results: r.results })),
  };
}

export function comparisonPage(inputs: unknown[]) {
  const sets = new Map<string, unknown[]>();
  for (const input of inputs) {
    const key = (input as { suite: string }).suite;
    const group = sets.get(key) ?? [];
    group.push(input);
    sets.set(key, group);
  }
  const comparisons = Array.from(sets.values(), compareRuns);
  if (!comparisons.length) throw new Error("No runs");
  const data = JSON.stringify({ comparisons, labels: observationNames }).replace(/</g, "\\u003c");
  return readFileSync(new URL("./banglaResults.html", import.meta.url), "utf8").replace(
    "/*RESULTS*/",
    () => data
  );
}

export async function installed(model: string, running = false): Promise<Release> {
  const url = "http://127.0.0.1:11434/api/" + (running ? "ps" : "tags");
  const response = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(5000) });
  if (!response.ok) throw new Error("Offline service unavailable");
  const data = await response.json();
  const entry = data.models.find((row: { name: string }) => row.name === model);
  if (!entry) throw new Error("Model unavailable");
  return release.parse({
    model,
    digest: entry.digest,
    residentBytes: running ? entry.size : null,
    context: running ? entry.context_length ?? null : null,
  });
}
export function checkSpellings() {
  let distinct = 0,
    matched = 0;
  const seen = new Set<string>();
  for (const { sample, latin, script } of spellingCases()) {
    const [, family, , ...turns] = sample;
    const key = JSON.stringify([family, turns]);
    if (seen.has(key)) throw new Error("Duplicate stress case");
    seen.add(key);
    distinct++;
    const original = turns[turns.length - 1].text;
    const { normalized = original, bengali } = readingHints(original);
    if (normalized.includes(latin) && bengali?.includes(script)) matched++;
  }
  return { distinct, matched };
}

// Same fixed research selection as the independent benchmark. The source
// labels do not cover age or child safety. Do not export case-level results.
export function publicSamples(path: string): Sample[] {
  const corpora = readArchives(path);
  return reviewLanguages.flatMap((language) =>
    corpora[language].selected.map(([label, previous, text], idx): Sample => {
      const target = { speaker: "reported" as const, text };
      if (language === "Bengali" && !previous) throw new Error("Missing peer turn");
      return previous
        ? [language, String(idx), label, { speaker: "other", text: previous }, target]
        : [language, String(idx), label, target];
    })
  );
}

async function main(args: string[]) {
  if (args.length === 1 && args[0] === "--spellings") {
    const result = checkSpellings();
    console.log(JSON.stringify({ readingVersion, ...result, modelRequests: 0 }));
    if (result.matched !== result.distinct) process.exitCode = 1;
    return;
  }
  if (!args.length) {
    console.log(
      JSON.stringify({
        version,
        development: developmentSamples.length,
        variants,
        enabled: observationMode() === "enabled",
        networkRequests: 0,
      })
    );
    return;
  }
  if ((args[0] === "--compare" || args[0] === "--html") && args.length >= 3) {
    const data = args.slice(1).map((path) => {
      if (statSync(path).size > 2_000_000) throw new Error("Unexpected report");
      return JSON.parse(readFileSync(path, "utf8"));
    });
    console.log(args[0] === "--html" ? comparisonPage(data) : JSON.stringify(compareRuns(data), null, 2));
    return;
  }
  let samples = developmentSamples;
  let source: Source = "development";
  if (args[0] !== "--run") throw new Error("Missing --run");
  if (args.length === 3 && args[1] === "--public") {
    samples = publicSamples(args[2]);
    source = "public";
  } else if (args.length === 4 && args[1] === "--consensus") {
    const reviewed = reviewAgreement(readAnswers(args[2]), readAnswers(args[3]), "bd");
    samples = reviewed.consensus;
    source = "consensus";
    console.error("Independent review", JSON.stringify(reviewed.human));
  } else if (args.length !== 1) throw new Error("Unknown options");
  const name = localModelName();
  if (!samples.length || !name || observationMode() !== "enabled")
    throw new Error("Local model or samples missing");
  const start = await installed(name);
  const result = await trial(samples, source, start);
  const end = await installed(name, true);
  if (start.digest !== end.digest || (await installed(name)).digest !== start.digest)
    throw new Error("Model changed");
  result.release = end;
  const output = {
    ...result,
    cases: source === "public" ? undefined : result.cases,
    results: summary(result),
  };
  console.log(JSON.stringify(output, null, 2));
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch(() => {
    console.error(
      "No valid comparison. Check offline settings, exact installed tag and input files. Use --run [--consensus A.json B.json | --public archive-directory] or --compare/--html run1.json run2.json."
    );
    process.exitCode = 1;
  });
}
