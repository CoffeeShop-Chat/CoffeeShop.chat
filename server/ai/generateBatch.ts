import { hashQuestion } from "../triviaDeduplication";
import { checkStructure } from "./structuralChecks";
import { classify, type Verdict } from "./classify";
import { mapLimit } from "./concurrency";
import { AI_CONCURRENCY } from "../triviaConfig";
import type { QuestionProvider, GenSpec, RawCandidate } from "./questionProvider";
import type { SimilarityIndex } from "../triviaSimilarity";

export interface PreparedQuestion {
  interest: string; difficulty: string; question: string;
  correctAnswer: string; wrongAnswers: string[];
  source: string; status: "published" | "pending_review";
  normalizedHash: string; tags: string[];
  meta: { generatedBy: string; verdicts: { by: string; verdict: Verdict }[]; explanation?: string };
}

export interface GenerateBatchInput {
  cells: GenSpec[];
  providers: QuestionProvider[];     // exactly 2 (generate + cross-verify)
  isKnownHash: (hash: string) => boolean | Promise<boolean>;
  // Optional: a reworded copy of a known question (same interest + answer, close
  // wording; server/triviaSimilarity.ts). Checked before verification, so copies
  // cost no verifier calls. Candidates that pass are counted, so a batch cannot
  // hold two copies of one fact either.
  rewordedCopies?: SimilarityIndex;
  concurrency?: number;              // max concurrent CLI calls (default AI_CONCURRENCY)
  // Topology of the two providers:
  //  - "cross" (default): both author every cell AND both verify every candidate
  //    (true cross-model consensus; ~2× the calls, split evenly).
  //  - "gen-validate": providers[0] authors only, providers[1] validates only
  //    (single validator). Concentrates the heavy per-candidate verification on
  //    one provider — used to spare the other provider's balance. Still cross-
  //    model (different model authors vs validates), but a single validator vote
  //    (no dual-approve), so weaker than "cross"; re-verify later for full rigor.
  topology?: "cross" | "gen-validate";
  // Override the `source` tag stamped on published/pending questions (default
  // keeps classify()'s "ai:consensus"). Lets a caller mark single-validator
  // output distinctly so a later cross-verify sweep can find it.
  sourceLabel?: string;
}

/**
 * Generate → structural pre-check → hash-dedup (vs known + within batch) →
 * verify → classify.
 *
 * In "cross" topology each candidate is verified by BOTH providers; in
 * "gen-validate" topology providers[0] authors and providers[1] is the sole
 * validator. Generation and verification are the slow part (live CLI calls), so
 * both are fanned out with bounded concurrency. Dedup runs synchronously BETWEEN
 * the two phases — reserving each hash before any verify starts — so concurrency
 * can't race two identical candidates past the de-dup check.
 *
 * Pure orchestration: providers + dedup injected, so unit-testable with no CLI/DB.
 */
export async function generateBatch(input: GenerateBatchInput): Promise<PreparedQuestion[]> {
  const [pa, pb] = input.providers;
  const limit = input.concurrency ?? AI_CONCURRENCY;
  const topology = input.topology ?? "cross";

  // ── Phase 1: generate. In "cross" each cell is authored by BOTH providers
  // (gen=pa/ver=pb and gen=pb/ver=pa); in "gen-validate" only pa authors (pb is
  // the validator). All fanned out concurrently. A provider failure (refusal,
  // timeout, bad output) drops just that task's contribution — never the batch.
  const pairings = topology === "gen-validate"
    ? ([[pa, pb]] as const)
    : ([[pa, pb], [pb, pa]] as const);
  const genTasks: { cell: GenSpec; gen: QuestionProvider; ver: QuestionProvider }[] = [];
  for (const cell of input.cells)
    for (const [gen, ver] of pairings)
      genTasks.push({ cell, gen, ver });

  const authoredNested = await mapLimit(genTasks, limit, async ({ cell, gen, ver }) => {
    try {
      const cands = await gen.generate(cell);
      return cands.map((c) => ({ c, by: gen.name, verifier: ver, cell }));
    } catch (e) {
      console.warn(`[generateBatch] ${gen.name} generate failed for ${cell.interest}/${cell.difficulty}: ${(e as Error).message}`);
      return [];
    }
  });

  // ── Phase 2: structural pre-check + within-batch dedup (synchronous, reserves
  // hashes), then the DB "already known?" check fanned out concurrently. The
  // within-batch reservation stays synchronous so two identical candidates can't
  // both pass; only the independent DB lookups are parallelized.
  const batchHashes = new Set<string>();
  const candidates: { c: RawCandidate; by: string; verifier: QuestionProvider; cell: GenSpec; hash: string }[] = [];
  for (const a of authoredNested.flat()) {
    if (!checkStructure(a.c).valid) continue;
    const hash = hashQuestion(a.c.question);
    if (batchHashes.has(hash)) continue;
    batchHashes.add(hash);
    candidates.push({ ...a, hash });
  }
  const known = await mapLimit(candidates, limit, (u) => Promise.resolve(input.isKnownHash(u.hash)));
  const unique = candidates.filter((u, i) => {
    if (known[i]) return false;
    const idx = input.rewordedCopies;
    if (!idx) return true;
    const q = { interest: u.cell.interest, question: u.c.question, correctAnswer: u.c.correctAnswer };
    if (idx.findCopy(q)) return false;
    idx.add(q);
    return true;
  });

  // ── Phase 3: verify each unique candidate. In "cross" both providers verify
  // (two verdicts, run in parallel per candidate); in "gen-validate" only the
  // validator (pb) verifies (one verdict, applied as both inputs to classify so
  // it gates on the single validator). Candidates run concurrently (bounded).
  const verified = await mapLimit(unique, limit, async (u) => {
    try {
      if (topology === "gen-validate") {
        const v = await pb.verify(u.c);
        return { u, otherVerdict: v, authorVerdict: v, verdicts: [{ by: pb.name, verdict: v }] };
      }
      const [otherVerdict, authorVerdict] = await Promise.all([
        u.verifier.verify(u.c),
        (u.by === pa.name ? pa : pb).verify(u.c),
      ]);
      return { u, otherVerdict, authorVerdict, verdicts: [{ by: u.verifier.name, verdict: otherVerdict }, { by: u.by, verdict: authorVerdict }] };
    } catch (e) {
      console.warn(`[generateBatch] verify failed for a ${u.cell.interest}/${u.cell.difficulty} candidate: ${(e as Error).message}`);
      return null; // can't classify without the verdict(s) → skip this candidate
    }
  });

  // ── Phase 4: classify + assemble (input order preserved by mapLimit).
  const out: PreparedQuestion[] = [];
  for (const v of verified) {
    if (!v) continue;
    const { u, otherVerdict, authorVerdict, verdicts } = v;
    const cls = classify(otherVerdict, authorVerdict);
    if ("drop" in cls) continue;
    out.push({
      interest: u.c.interest, difficulty: u.c.difficulty, question: u.c.question,
      correctAnswer: u.c.correctAnswer, wrongAnswers: u.c.wrongAnswers,
      source: input.sourceLabel ?? cls.source, status: cls.status, normalizedHash: u.hash, tags: u.cell.theme ? [u.cell.theme] : [],
      meta: { generatedBy: u.by, explanation: u.c.explanation, verdicts },
    });
  }
  return out;
}
