#!/usr/bin/env tsx
/**
 * Claude cross-verify sweep over single-validator `ai:codex-validated` rows.
 *
 * Background: the 2026-06-06 ratio fill ran in `gen-validate` topology with
 * Codex as the SOLE validator (to spare Claude balance). Those published rows
 * carry `source='ai:codex-validated'` and never got the dual-model second
 * opinion that the default `cross` consensus path provides. This sweep supplies
 * the missing Claude vote.
 *
 * For each active, published `ai:codex-validated` question, Claude re-checks it
 * for ACCURACY ONLY (difficulty ignored — same prompt the pending-queue triage
 * uses). The stored tag IS Codex's prior approval, so Claude is the second
 * validator and we apply the codebase's conservative triage contract:
 *   - Claude approve (conf ≥ minConf) → genuine dual-model consensus
 *                                        → source='ai:consensus' (stays published)
 *   - Claude reject, OR low-confidence approve (split / weak signal)
 *                                        → status='pending_review' (pulled from
 *                                          live serving, queued for a human)
 *   - Claude CLI error                  → left unchanged (never act on an error)
 *
 * Nothing is hard-deleted: the worst outcome is a question moving to the human
 * review queue. Decisions are applied per-question, so an interrupted run keeps
 * everything it already decided.
 *
 * Safe by default: DRY-RUN unless `--apply` is passed. Re-runnable: it only
 * targets rows still tagged `ai:codex-validated`, so a later mop-up skips
 * everything already upgraded. (Note: `triage-pending-trivia.ts` can re-publish
 * a downgraded codex-validated row without clearing its source, which makes it
 * resurface here — harmless, and it converges as rows settle into consensus.)
 *
 * Usage:
 *   npx tsx --env-file=.env scripts/cross-verify-codex-validated.ts            # dry run (no writes)
 *   npx tsx --env-file=.env scripts/cross-verify-codex-validated.ts --apply    # apply decisions
 * The scripts import server/db without server/loadEnv, so --env-file is required.
 * Recommended env: AI_CLAUDE_MODEL=claude-sonnet-4-6 (light on the hourly balance)
 * and AI_CLAUDE_CONCURRENCY=2 — higher sustained concurrency exhausts the Claude
 * hourly limit and rows start erroring (left unchanged; re-run after recovery).
 */
import { db } from "../server/db";
import { triviaQuestions } from "../shared/schema";
import { and, eq } from "drizzle-orm";
import { makeClaudeProvider } from "../server/ai/cliProviders";
import { mapLimit } from "../server/ai/concurrency";
import { AI_CLAUDE_CONCURRENCY } from "../server/triviaConfig";
import { TRIAGE_MIN_CONF } from "../server/ai/triagePending";
import type { RawCandidate } from "../server/ai/questionProvider";

async function main() {
  const apply = process.argv.includes("--apply");
  const claude = makeClaudeProvider();
  if (!claude.verifyAccuracy) throw new Error("claude provider lacks verifyAccuracy");

  const rows = await db.select({
    id: triviaQuestions.id, interest: triviaQuestions.interest, difficulty: triviaQuestions.difficulty,
    question: triviaQuestions.question, correctAnswer: triviaQuestions.correctAnswer, wrongAnswers: triviaQuestions.wrongAnswers,
  }).from(triviaQuestions).where(and(
    eq(triviaQuestions.isActive, true),
    eq(triviaQuestions.status, "published"),
    eq(triviaQuestions.source, "ai:codex-validated"),
  ));

  console.log(`${apply ? "APPLY" : "DRY-RUN"}: Claude cross-verifying ${rows.length} ai:codex-validated published questions (accuracy-only)…`);

  const counts = { consensus: 0, downgrade: 0, error: 0 };
  const downgradeSamples: string[] = [];
  let done = 0;

  await mapLimit(rows, AI_CLAUDE_CONCURRENCY, async (r) => {
    const cand: RawCandidate = {
      interest: r.interest, difficulty: r.difficulty, question: r.question,
      correctAnswer: r.correctAnswer, wrongAnswers: (r.wrongAnswers as string[]) ?? [],
    };
    let outcome: "consensus" | "downgrade";
    try {
      const v = await claude.verifyAccuracy!(cand);
      outcome = v.approve && v.confidence >= TRIAGE_MIN_CONF ? "consensus" : "downgrade";
      if (outcome === "downgrade" && downgradeSamples.length < 20) {
        downgradeSamples.push(`[${r.interest}/${r.difficulty}] ${r.question} → ${r.correctAnswer} (approve=${v.approve} conf=${v.confidence})`);
      }
    } catch (e) {
      counts.error++; // a CLI failure must never move a question
      if (++done % 25 === 0) console.log(`  …${done}/${rows.length} (consensus ${counts.consensus} / downgrade ${counts.downgrade} / err ${counts.error})`);
      return;
    }
    counts[outcome]++;
    if (apply) {
      await db.update(triviaQuestions)
        .set(outcome === "consensus" ? { source: "ai:consensus" } : { status: "pending_review" })
        .where(eq(triviaQuestions.id, r.id));
    }
    if (++done % 25 === 0) console.log(`  …${done}/${rows.length} (consensus ${counts.consensus} / downgrade ${counts.downgrade} / err ${counts.error})`);
  });

  console.log(`\n=== CROSS-VERIFY ${apply ? "APPLIED" : "(dry run — no writes)"} ===`);
  console.log(`consensus (→ai:consensus, published): ${counts.consensus}  |  downgrade (→pending_review): ${counts.downgrade}  |  cli-error→unchanged: ${counts.error}`);
  console.log(`\nSample of DOWNGRADE decisions (Claude disagreed / low confidence):`);
  downgradeSamples.forEach((s) => console.log(`  ⚠ ${s}`));
  if (!apply) console.log(`\nRe-run with --apply to write these decisions.`);
  process.exit(0);
}
main().catch((e) => { console.error(e); process.exit(1); });
