#!/usr/bin/env tsx
/**
 * Automated re-verification triage of the pending_review queue.
 *
 * Each pending question is re-checked for ACCURACY ONLY (difficulty ignored) by
 * two Claude models (Sonnet and Opus by default; AI_TRIAGE_MODELS="a,b"), then:
 *   - both reject                  → status='rejected', is_active=false (drop)
 *   - both approve (≥ minConf)     → status='published'
 *   - split / low-confidence / CLI error → left in pending_review for a human
 *
 * Safe by default: DRY-RUN unless `--apply` is passed. Decisions are applied
 * per-question, so an interrupted run still persists what it decided.
 *
 * Usage:
 *   npx tsx scripts/triage-pending-trivia.ts            # dry run (no writes)
 *   npx tsx scripts/triage-pending-trivia.ts --apply    # apply decisions
 * Keep AI_CONCURRENCY low (e.g. 2): every check runs on the Claude subscription.
 * (Until 2026-12-16 the second vote came from the Codex CLI.)
 */
import { db } from "../server/db";
import { triviaQuestions } from "../shared/schema";
import { and, eq } from "drizzle-orm";
import { makeClaudeProvider } from "../server/ai/cliProviders";
import { triageDecision, type TriageDecision } from "../server/ai/triagePending";
import { mapLimit } from "../server/ai/concurrency";
import { AI_CONCURRENCY } from "../server/triviaConfig";
import type { RawCandidate } from "../server/ai/questionProvider";

async function main() {
  const apply = process.argv.includes("--apply");
  const [modelA, modelB] = (process.env.AI_TRIAGE_MODELS || "sonnet,opus").split(",").map((m) => m.trim());
  if (!modelA || !modelB || modelA === modelB) throw new Error("AI_TRIAGE_MODELS must name two different Claude models, e.g. sonnet,opus");
  const first = makeClaudeProvider(undefined, { model: modelA, name: `claude-${modelA}` });
  const second = makeClaudeProvider(undefined, { model: modelB, name: `claude-${modelB}` });
  if (!first.verifyAccuracy || !second.verifyAccuracy) throw new Error("providers lack verifyAccuracy");

  const rows = await db.select({
    id: triviaQuestions.id, interest: triviaQuestions.interest, difficulty: triviaQuestions.difficulty,
    question: triviaQuestions.question, correctAnswer: triviaQuestions.correctAnswer, wrongAnswers: triviaQuestions.wrongAnswers,
  }).from(triviaQuestions).where(and(eq(triviaQuestions.isActive, true), eq(triviaQuestions.status, "pending_review")));

  console.log(`${apply ? "APPLY" : "DRY-RUN"}: re-verifying ${rows.length} pending_review questions (accuracy-only, ${first.name} + ${second.name})…`);

  const counts: Record<TriageDecision | "error", number> = { publish: 0, reject: 0, keep: 0, error: 0 };
  const rejectSamples: string[] = [];
  let done = 0;

  await mapLimit(rows, AI_CONCURRENCY, async (r) => {
    const cand: RawCandidate = {
      interest: r.interest, difficulty: r.difficulty, question: r.question,
      correctAnswer: r.correctAnswer, wrongAnswers: (r.wrongAnswers as string[]) ?? [],
    };
    let decision: TriageDecision;
    try {
      const [a, b] = await Promise.all([first.verifyAccuracy!(cand), second.verifyAccuracy!(cand)]);
      decision = triageDecision(a, b);
      if (decision === "reject" && rejectSamples.length < 15) {
        rejectSamples.push(`[${r.interest}/${r.difficulty}] ${r.question} → ${r.correctAnswer}`);
      }
    } catch (e) {
      counts.error++; decision = "keep"; // a CLI failure must never drop a question
      if (++done % 25 === 0) console.log(`  …${done}/${rows.length}`);
      return;
    }
    counts[decision]++;
    if (apply && decision !== "keep") {
      await db.update(triviaQuestions)
        .set(decision === "publish" ? { status: "published" } : { status: "rejected", isActive: false })
        .where(eq(triviaQuestions.id, r.id));
    }
    if (++done % 25 === 0) console.log(`  …${done}/${rows.length} (pub ${counts.publish} / rej ${counts.reject} / keep ${counts.keep})`);
  });

  console.log(`\n=== TRIAGE ${apply ? "APPLIED" : "(dry run — no writes)"} ===`);
  console.log(`publish: ${counts.publish}  |  reject: ${counts.reject}  |  keep: ${counts.keep}  |  cli-error→keep: ${counts.error}`);
  console.log(`\nSample of REJECT decisions (confirmed accuracy/ambiguity defects):`);
  rejectSamples.forEach((s) => console.log(`  ✗ ${s}`));
  if (!apply) console.log(`\nRe-run with --apply to write these decisions.`);
  process.exit(0);
}
main().catch((e) => { console.error(e); process.exit(1); });
