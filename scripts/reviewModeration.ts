import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { config } from "dotenv";
import { z } from "zod";
import { observationLabels, observationNames, type ObservationLabel } from "@shared/moderationObservation";
import {
  localModelName,
  observationMode,
  observationVersion,
  predictContext,
  type Excerpt,
} from "../server/localReview";
import { reviewDialogues } from "../tests/fixtures/banglaDialogues";
import { baseline, challenge, type Sample } from "../tests/fixtures/observationSamples";
import { evaluate, score, validationSamples } from "./evaluateObservation";

const languages = ["Bengali", "Banglish"] as const;
const slots = ["A", "B"] as const;
type Language = (typeof languages)[number];
type Slot = (typeof slots)[number];
const fingerprint = (data: unknown) =>
  createHash("sha256").update(JSON.stringify(data)).digest("hex").slice(0, 24);
const answer = z
  .object({ id: z.string().regex(/^[a-f0-9]{24}$/), judgment: z.enum(observationLabels) })
  .strict();
const sheet = z
  .object({
    study: z.string(),
    language: z.enum(languages),
    slot: z.enum(slots),
    answers: z.array(answer).max(500),
  })
  .strict();

type Case = { id: string; turns: Excerpt[] };

// Case IDs, presentation order and study identity depend only on the
// visible material and rubric. Never pass the scenario name or author label.
type Study = "original" | "bd";
export function packet(language: Language, slot: Slot, collection: Study = "original") {
  const cases: Case[] = [];
  if (collection === "bd") {
    for (const turns of reviewDialogues(language)) cases.push({ id: fingerprint([language, turns]), turns });
  } else {
    for (const [lang, , , ...turns] of [...baseline, ...challenge, ...validationSamples()]) {
      if (lang === language) cases.push({ id: fingerprint([lang, turns]), turns });
    }
  }
  const ids = new Set(cases.map((c) => c.id));
  if (ids.size !== cases.length) throw new Error("Duplicate case in review");
  const study = fingerprint([
    collection === "bd" ? "bd-review-v1" : "review-v1",
    observationNames,
    [...ids].sort(),
  ]);
  const key = (id: string) => fingerprint([slot, id]);
  cases.sort((a, b) => key(a.id).localeCompare(key(b.id)));
  return { study, language, slot, labels: observationNames, cases };
}

export function reviewPage(language: Language, slot: Slot, collection: Study = "original") {
  const html = readFileSync(new URL("./moderationReview.html", import.meta.url), "utf8");
  const data = JSON.stringify(packet(language, slot, collection)).replace(/</g, "\\u003c");
  const page = collection === "bd" ? html.replace("geowhisper-review-", "geowhisper-bd-") : html;
  return page.replace("/*PACKET*/", () => data);
}

function parse(input: unknown, collection: Study) {
  const review = sheet.parse(input);
  const current = packet(review.language, review.slot, collection);
  const answers = new Map(review.answers.map((a) => [a.id, a.judgment]));
  if (
    review.study !== current.study ||
    review.answers.length !== current.cases.length ||
    answers.size !== review.answers.length ||
    current.cases.some((c) => !answers.has(c.id))
  ) {
    throw new Error("Incomplete, duplicate or stale sheet");
  }
  return { ...current, answers };
}

export function reviewAgreement(first: unknown, second: unknown, collection: Study) {
  const a = parse(first, collection),
    b = parse(second, collection);
  if (a.language !== b.language || a.slot === b.slot)
    throw new Error("Require different slots in the same study");
  const consensus: Sample[] = [];
  const disagreements: string[] = [];
  const byLabel: Partial<Record<ObservationLabel, number>> = {};
  for (const { id, turns } of a.cases) {
    const judgment = a.answers.get(id)!;
    if (judgment !== b.answers.get(id)) {
      disagreements.push(id);
      continue;
    }
    byLabel[judgment] = (byLabel[judgment] ?? 0) + 1;
    if (judgment !== "uncertain") consensus.push([a.language, id, judgment, turns[0], ...turns.slice(1)]);
  }
  const human = {
    study: a.study,
    language: a.language,
    total: a.cases.length,
    matched: a.cases.length - disagreements.length,
    byLabel,
    comparable: consensus.length,
    disagreements,
  };
  return { human, consensus };
}

export async function compareReviews(
  first: unknown,
  second: unknown,
  model?: string,
  predict = predictContext,
  collection: Study = "original"
) {
  const { human, consensus } = reviewAgreement(first, second, collection);
  const { byLabel } = human;
  if (!model || !consensus.length) return { human };
  const results = await evaluate(consensus, model, predict);
  const total = score(results);
  if (total.failed || results.length !== consensus.length) throw new Error("Incomplete model comparison");
  const categories = observationLabels
    .filter((label) => byLabel[label] && label !== "uncertain")
    .map((label) => ({
      label,
      ...score(results.filter((r) => r.expected === label)),
    }));
  return { human, local: { model, version: observationVersion, total, categories } };
}

export function readAnswers(file: string) {
  if (statSync(file).size > 100_000) throw new Error("Unexpected answer file");
  return JSON.parse(readFileSync(file, "utf8")) as unknown;
}

async function main(args: string[]) {
  const collection: Study = args[0] === "--bangla" ? "bd" : "original";
  if (collection === "bd") args = args.slice(1);
  const dir = collection === "bd" ? ".moderation-review/bd-v1" : ".moderation-review";
  if (!args.length) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    for (const lang of languages)
      for (const slot of slots) {
        const html = reviewPage(lang, slot, collection);
        const path = join(dir, lang + "-" + slot + ".html");
        try {
          writeFileSync(path, html, { flag: "wx", mode: 0o600 });
        } catch (err) {
          if ((err as NodeJS.ErrnoException).code !== "EEXIST" || readFileSync(path, "utf8") !== html)
            throw err;
        }
        console.log(path);
      }
    console.log("Assign A and B to different fluent reviewers for each language. Each file works offline.");
    return;
  }
  if (args[0] !== "--compare" || !(args.length === 3 || (args.length === 4 && args[3] === "--run"))) {
    throw new Error("Invalid arguments");
  }
  let model: string | undefined;
  if (args[3]) {
    config({ quiet: true });
    model = localModelName() ?? undefined;
    if (!model || observationMode() !== "enabled") throw new Error("Local model disabled");
  }
  const results = await compareReviews(
    readAnswers(args[1]),
    readAnswers(args[2]),
    model,
    predictContext,
    collection
  );
  console.log(JSON.stringify(results, null, 2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch(() => {
    console.error(
      process.argv.length === 2
        ? "Could not create review files. Preserve existing work and move older packets out of .moderation-review."
        : "Use [--bangla] --compare A.json B.json [--run] with two complete, different packets of the same language and version. For --run check the configured local model."
    );
    process.exitCode = 1;
  });
}
