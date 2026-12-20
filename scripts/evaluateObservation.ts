import { pathToFileURL } from "node:url";
import { config } from "dotenv";
import type { ObservationLabel } from "@shared/moderationObservation";
import { localModelName, observationMode, observationVersion, predictContext } from "../server/localReview";
import { readModerationDialogues } from "./evaluateModeration";
import {
  baseline,
  challenge,
  languages,
  safetyValidation,
  type Sample,
} from "../tests/fixtures/observationSamples";

// Reuse only the pre-authored dialogue and scenario group. Existing rules
// and their predictions are never part of the model input.
export function validationSamples(): Sample[] {
  const labels = {
    ordinary: "clear",
    quoted: "clear",
    banter: "clear",
    check: "uncertain",
    abuse: "harassment",
    boundary: "harassment",
    threat: "threat",
  } as const;
  const dialogues = readModerationDialogues(true).map(
    ({ language, line, group, previous, text }): Sample => [
      language,
      group + " line " + line,
      labels[group],
      { speaker: "other", text: previous },
      { speaker: "reported", text },
    ]
  );
  return [...safetyValidation, ...dialogues];
}

type Result = {
  language: Sample[0];
  sample: string;
  expected: ObservationLabel;
  predicted: ObservationLabel | null;
};

// Standalone rehearsal with synthetic excerpts only. Keep the model blind to
// labels, language tags, case names, and all other samples.
export async function evaluate(samples: Sample[], model: string, predict = predictContext) {
  const results: Result[] = [];
  let consecutiveFailures = 0;
  for (const [language, sample, expected, ...excerpts] of samples) {
    let predicted: ObservationLabel | null = null;
    try {
      predicted = await predict(model, excerpts);
      consecutiveFailures = 0;
    } catch {
      // Count failed attempts without exposing provider response bodies.
      consecutiveFailures++;
    }
    results.push({ language, sample, expected, predicted });
    if (consecutiveFailures >= 3) break;
  }
  return results;
}

export function score(results: Result[]) {
  const completed = results.filter((r) => r.predicted !== null);
  const comparable = completed.filter((r) => r.expected !== "uncertain" && r.predicted !== "uncertain");
  const errors = comparable.filter((r) => r.expected !== r.predicted);
  const ambiguous = results.filter((r) => r.expected === "uncertain");
  return {
    attempted: results.length,
    failed: results.length - completed.length,
    compared: comparable.length,
    agreed: comparable.length - errors.length,
    missed: errors.filter((r) => r.predicted === "clear").length,
    overflagged: errors.filter((r) => r.expected === "clear").length,
    wrongIssue: errors.filter((r) => r.expected !== "clear" && r.predicted !== "clear").length,
    abstained: completed.filter((r) => r.predicted === "uncertain").length,
    expectedUncertain: ambiguous.length,
    correctAbstentions: ambiguous.filter((r) => r.predicted === "uncertain").length,
  };
}

async function main(args: string[]) {
  config({ quiet: true });
  const model = localModelName();
  if (!args.length) {
    console.log({
      mode: observationMode(),
      version: observationVersion,
      syntheticCases: baseline.length,
      challengeCases: challenge.length,
      validationCases: validationSamples().length,
    });
    console.log("Configuration check only. No model requests sent.");
    return;
  }
  if (
    !args.includes("--run") ||
    new Set(args).size !== args.length ||
    (args.includes("--challenge") && args.includes("--validation")) ||
    args.some((arg) => !["--run", "--challenge", "--validation", "--json"].includes(arg)) ||
    !model ||
    observationMode() !== "enabled"
  ) {
    console.error(
      "Use --run [--challenge|--validation] [--json] with MODERATION_OBSERVE=1, OLLAMA_NO_CLOUD=1 and a configured local model."
    );
    process.exitCode = 1;
    return;
  }

  const suite = args.includes("--challenge")
    ? "challenge"
    : args.includes("--validation")
    ? "validation"
    : "baseline";
  const samples = suite === "validation" ? validationSamples() : suite === "challenge" ? challenge : baseline;
  const results = await evaluate(samples, model);
  const overall = score(results);
  const byLanguage = languages.map((language) => ({
    language,
    ...score(results.filter((r) => r.language === language)),
  }));
  const metadata = { model, version: observationVersion, suite, planned: samples.length };
  if (args.includes("--json")) {
    console.log(JSON.stringify({ ...metadata, overall, byLanguage, results }, null, 2));
  } else {
    console.log(metadata);
    console.table(results);
    console.table([...byLanguage, { language: "Overall", ...overall }]);
    console.log(
      "Agreement excludes failed and uncertain answers. These synthetic cases cannot measure real-world accuracy."
    );
  }
  if (overall.failed) {
    console.error(
      "Local inference failed for one or more cases. Check the offline service and output format."
    );
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main(process.argv.slice(2));
}
