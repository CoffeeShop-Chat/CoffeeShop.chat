import { execFileSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { config } from "dotenv";
import { z } from "zod";
import { localModelName, observationMode, observationVersion, predictContext } from "../server/localReview";
import type { Sample } from "../tests/fixtures/observationSamples";
import { evaluate, score } from "./evaluateObservation";

// Only verified publisher archives are supported. No application data or
// model endpoint is needed to count the available examples.
const labels = ["clear", "harassment", "threat"] as const;
const text = z.string().min(1).max(600);
const data = z.object({
  eligible: z.object({ clear: z.number(), harassment: z.number(), threat: z.number() }),
  selected: z
    .array(z.tuple([z.enum(labels), text.nullable(), text]))
    .min(1)
    .max(120),
});
type Corpus = z.infer<typeof data>;
type Results = Awaited<ReturnType<typeof evaluate>>;

export function readArchives(directory: string) {
  const script = fileURLToPath(new URL("./publicModerationData.py", import.meta.url));
  const raw = execFileSync("python3", ["-I", script, "--pipe", directory], {
    encoding: "utf8",
    timeout: 30_000,
    maxBuffer: 2_000_000,
    stdio: ["ignore", "pipe", "pipe"],
  });
  return z.object({ Bengali: data, Banglish: data }).parse(JSON.parse(raw));
}

function counts(corpus: Corpus) {
  return {
    eligible: corpus.eligible,
    selected: Object.fromEntries(
      labels.map((label) => [label, corpus.selected.filter(([l]) => l === label).length])
    ),
  };
}

function summarize(rows: Results) {
  return {
    overall: score(rows),
    bySourceLabel: Object.fromEntries(
      labels.map((label) => {
        const group = rows.filter((r) => r.expected === label);
        const predictions: Record<string, number> = {};
        for (const row of group) {
          const key = row.predicted ?? "failed";
          predictions[key] = (predictions[key] ?? 0) + 1;
        }
        return [label, { count: group.length, predictions }];
      })
    ),
  };
}

// Only compare completed pairs. An abstention counts as no exact match.
// A model failure aborts the benchmark instead of reducing the denominator.
function paired(withContext: Results, alone: Results) {
  let helped = 0,
    hurt = 0,
    changed = 0;
  for (const [i, row] of withContext.entries()) {
    const before = alone[i].predicted;
    if (row.predicted === before) continue;
    changed++;
    if (row.predicted === row.expected) helped++;
    if (before === row.expected) hurt++;
  }
  return { pairs: withContext.length, changed, helped, hurt };
}

export async function benchmark(
  corpora: Record<"Bengali" | "Banglish", Corpus>,
  model: string,
  predict = predictContext
) {
  let retries = 0;
  const run = async (language: "Bengali" | "Banglish", context: boolean) => {
    const samples = corpora[language].selected.map(([label, previous, reply], i): Sample => {
      const target = { speaker: "reported" as const, text: reply };
      if (context) {
        if (!previous) throw new Error("Missing paired context");
        return [language, String(i), label, { speaker: "other", text: previous }, target];
      }
      return [language, String(i), label, target];
    });
    const rows = await evaluate(samples, model, predict);
    if (rows.length !== samples.length) throw new Error("Incomplete predictions");
    // Repeat only a failed request, with the original unchanged input.
    // A valid label (including an abstention) is always final.
    for (let i = 0; i < rows.length; i++) {
      for (let retry = 0; rows[i].predicted === null && retry < 2; retry++) {
        retries++;
        const [retried] = await evaluate([samples[i]], model, predict);
        rows[i] = retried;
      }
      if (rows[i].predicted === null) throw new Error("Incomplete predictions");
    }
    return rows;
  };
  const contextual = await run("Bengali", true);
  const isolated = await run("Bengali", false);
  const single = await run("Banglish", false);
  return {
    model,
    version: observationVersion,
    retries,
    Bengali: {
      contextual: summarize(contextual),
      isolated: summarize(isolated),
      effect: paired(contextual, isolated),
    },
    Banglish: { isolated: summarize(single) },
  };
}

async function main(args: string[]) {
  config({ quiet: true });
  if (
    !args.length ||
    args[0].startsWith("-") ||
    args.length > 2 ||
    (args.length === 2 && args[1] !== "--run")
  ) {
    console.error("Use npm run moderation:benchmark -- <archive-directory> [--run]");
    process.exitCode = 1;
    return;
  }
  const model = localModelName();
  if (args[1] && (!model || observationMode() !== "enabled")) {
    console.error("The benchmark requires the configured offline model and MODERATION_OBSERVE=1.");
    process.exitCode = 1;
    return;
  }
  try {
    const corpora = readArchives(args[0]);
    const summary = { Bengali: counts(corpora.Bengali), Banglish: counts(corpora.Banglish) };
    const results = args[1] && model ? await benchmark(corpora, model) : undefined;
    console.log(JSON.stringify({ summary, results }, null, 2));
  } catch {
    // Never echo parsing errors, subprocess output, or untrusted excerpts.
    console.error(
      "Benchmark incomplete. Verify Python 3, both archive versions and the local service if enabled."
    );
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  await main(process.argv.slice(2));
