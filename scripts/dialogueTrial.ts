import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { z } from "zod";
import { observationLabels, observationNames } from "@shared/moderationObservation";
import {
  type Excerpt,
  localModelName,
  observationMode,
  predictContext,
  predictOfflineDialogue,
} from "../server/localReview";
import { developmentSamples } from "../tests/fixtures/banglaDialogues";
import { dialogueContrasts } from "../tests/fixtures/dialogueContrasts";
import { languages, type Sample } from "../tests/fixtures/observationSamples";
import {
  contextGroups,
  flag,
  installed,
  measurements,
  publicSamples,
  suiteId,
  version as control,
} from "./banglaTrial";
import { dialogueMessages, dialogueVersion } from "./dialoguePrompt";

type Arm = "original" | "dialogue";
const label = z.enum(observationLabels);
type Prediction = { label: z.infer<typeof label>; ms: number };
type Result = Record<Arm, Prediction> & { expected: Sample[2] };
const predict = (model: string, turns: Excerpt[], arm: Arm) =>
  arm === "original"
    ? predictContext(model, turns, "original")
    : predictOfflineDialogue(model, dialogueMessages(turns));

type Case = { language: Sample[0]; name: string; ending: string; score: Result };

// Simulate one human review per conversation. This is a coverage estimate,
// never a predicted category or a way to resolve model disagreements.
export function reviewIfEither(rows: Result[]) {
  const definite = rows.filter((r) => r.expected !== "uncertain");
  const issues = definite.filter((r) => flag(r.expected));
  const requested = definite.filter((r) => flag(r.original.label) || flag(r.dialogue.label));
  const caught = requested.filter((r) => flag(r.expected)).length;
  return {
    considered: definite.length,
    reviews: requested.length,
    issues: issues.length,
    caught,
    missed: issues.length - caught,
    falseAlarms: requested.length - caught,
  };
}

function summarize(cases: Case[], contrasts: boolean) {
  const rows = cases.map((c) => c.score);
  function score(arm: Arm) {
    return {
      ...measurements(rows, arm),
      ...(contrasts && { context: contextGroups(cases, arm) }),
    };
  }
  return { original: score("original"), dialogue: score("dialogue"), either: reviewIfEither(rows) };
}

// Run both arms on the same original excerpts. Neither receives labels, case
// names, language tags, the other arm's guesses or any subsequent message.
export async function pairedTrial(
  samples: Sample[],
  model: string,
  source: "development" | "contrasts" | "public",
  classify = predict
) {
  if (!samples.length) throw new Error("Missing samples");
  const seen = new Set<string>();
  for (const [, , , ...turns] of samples) {
    const key = JSON.stringify(turns);
    if (seen.has(key)) throw new Error("Duplicate conversation");
    seen.add(key);
    // Validate both arms' common input bounds before any inference.
    dialogueMessages(turns);
  }
  const retries = { original: 0, dialogue: 0 };
  async function run(arm: Arm, control?: Prediction[]) {
    const predictions: Prediction[] = [];
    for (const [i, [, , , ...turns]] of samples.entries()) {
      // With no history the policy is identical to the control. Reuse its
      // decision (including abstentions) instead of sampling it twice.
      if (control && turns.length === 1) {
        predictions.push(control[i]);
        continue;
      }
      const start = performance.now();
      async function attempt() {
        return label.parse(await classify(model, turns, arm));
      }
      const value = await attempt().catch(() => {
        retries[arm]++;
        return attempt().catch(() => {
          throw new Error("Incomplete dialogue trial");
        });
      });
      predictions.push({ label: value, ms: Math.round(performance.now() - start) });
    }
    return predictions;
  }
  const original = await run("original");
  const dialogue = await run("dialogue", original);
  const rows = samples.map(([language, name, expected, ...turns], i) => ({
    language,
    name,
    ending: turns.at(-1)!.text,
    score: { expected, original: original[i], dialogue: dialogue[i] },
  }));
  const groups = (keys: readonly string[], matches: (s: Case, k: string) => boolean) =>
    Object.fromEntries(
      keys.flatMap((key) => {
        const selected = rows.filter((s) => matches(s, key));
        return selected.length ? [[key, summarize(selected, source !== "public")]] : [];
      })
    );
  // Only fixed, non-identifying names and aggregates leave this process.
  return {
    source,
    suite: suiteId(source, samples),
    retries,
    reusedStandalone: samples.filter((s) => s.length === 4).length,
    all: summarize(rows, source !== "public"),
    languages: groups(languages, (s, key) => s.language === key),
    ...(source === "contrasts" && {
      topics: groups([...new Set(dialogueContrasts.map((s) => s[1].split("-")[0]))], (s, key) =>
        s.name.startsWith(key + "-")
      ),
    }),
  };
}

export async function runDialogue(args: string[]) {
  const versions = { control, candidate: dialogueVersion };
  if (!args.length) {
    return {
      ...versions,
      development: developmentSamples.length,
      contrasts: dialogueContrasts.length,
      networkRequests: 0,
    };
  }
  const html = args.at(-1) === "--html";
  if (html) args = args.slice(0, -1);
  const research = args.length === 3 && args[1] === "--public";
  if (args[0] !== "--run" || !(args.length === 1 || research)) throw new Error("Invalid arguments");
  const model = localModelName();
  if (!model || observationMode() !== "enabled") throw new Error("Offline model disabled");
  const start = await installed(model);
  const results = research
    ? [await pairedTrial(publicSamples(args[2]), model, "public")]
    : [
        await pairedTrial(developmentSamples, model, "development"),
        await pairedTrial(dialogueContrasts, model, "contrasts"),
      ];
  const release = await installed(model, true);
  if (release.digest !== start.digest || (await installed(model)).digest !== start.digest)
    throw new Error("Model changed");
  const report = { ...versions, release, results };
  return html ? dialoguePage(report) : report;
}

type TrialReport = {
  control: string;
  candidate: string;
  release: Awaited<ReturnType<typeof installed>>;
  results: Awaited<ReturnType<typeof pairedTrial>>[];
};

// Render only aggregates generated in this process. The CLI never accepts
// external JSON, reviewer exports or lines of chat as report inputs.
export function dialoguePage(report: TrialReport) {
  const names: Record<string, string> = {
    banter: "Banter",
    nickname: "Nicknames",
    sarcasm: "Sarcasm",
    age: "Short age answers",
    birthday: "Birthdays",
    quotedAge: "Quoted ages",
    quotedThreat: "Quoted threats",
  };
  const comparisons = report.results.map(
    ({ source, suite, languages, topics, all, retries, reusedStandalone }) => ({
      version: report.control + " vs " + report.candidate,
      source,
      suite,
      reusedStandalone,
      models: [
        {
          release: report.release,
          retries: retries.original + retries.dialogue,
          results: {
            All: all,
            ...languages,
            ...Object.fromEntries(Object.entries(topics ?? {}).map(([key, score]) => [names[key], score])),
          },
        },
      ],
    })
  );
  const data = JSON.stringify({ comparisons, labels: observationNames, dialogue: true }).replace(
    /</g,
    "\\u003c"
  );
  return readFileSync(new URL("./banglaResults.html", import.meta.url), "utf8").replace(
    "/*RESULTS*/",
    () => data
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runDialogue(process.argv.slice(2))
    .then((result) => console.log(typeof result === "string" ? result : JSON.stringify(result, null, 2)))
    .catch(() => {
      console.error(
        "No complete dialogue trial. Check offline settings, model and inputs. Use --run [--public archive-directory] [--html]."
      );
      process.exitCode = 1;
    });
}
