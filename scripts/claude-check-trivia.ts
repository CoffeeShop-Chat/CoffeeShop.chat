#!/usr/bin/env tsx
/**
 * Two-Claude-model accuracy check for questions that skipped the usual
 * writes-and-checks process (founder decision 2026-12-22).
 *
 *   --source <label>     re-check live questions with that source (e.g. ai:codex):
 *                          both approve → source='ai:consensus' (stays live)
 *                          both reject  → status='rejected', inactive
 *                          split / weak → status='pending_review' (admin queue)
 *   --proposals <csv>    check proposed fixes (audit census queue.csv); a fix is
 *                        applied only when both models approve the NEW version
 *   --apply              write decisions (default: dry run, no writes)
 *   --limit <n>          only the first n items (for a trial run)
 *
 * Models: AI_TRIAGE_MODELS (default "sonnet,opus"), the same rule as
 * scripts/triage-pending-trivia.ts. A CLI error never changes a row.
 * Every decision is appended to data/claude-check-<mode>[-dryrun].jsonl (gitignored);
 * a re-run skips items already decided there, so an interrupted run resumes.
 * Keep AI_CLAUDE_CONCURRENCY low (2): sustained load hits the hourly limit.
 *
 *   npx tsx --env-file=.env scripts/claude-check-trivia.ts --source ai:codex --limit 20
 *   npx tsx --env-file=.env scripts/claude-check-trivia.ts --proposals data/.../queue.csv --apply
 */
import { readFileSync, appendFileSync, existsSync, mkdirSync } from "node:fs";
import { and, eq, ne } from "drizzle-orm";
import { db } from "../server/db";
import { triviaQuestions } from "../shared/schema";
import { makeClaudeProvider } from "../server/ai/cliProviders";
import { mapLimit } from "../server/ai/concurrency";
import { triageDecision } from "../server/ai/triagePending";
import { sourceCheckUpdate, parseProposals, proposalUpdate, readCheckLog } from "../server/ai/claudeCheck";
import type { RawCandidate } from "../server/ai/questionProvider";

const arg = (name: string) => {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
};

async function main() {
  const apply = process.argv.includes("--apply");
  const source = arg("--source");
  const proposalsFile = arg("--proposals");
  const limit = Number(arg("--limit") ?? 0);
  if (!source === !proposalsFile) throw new Error("Pass exactly one of --source <label> or --proposals <csv>");

  const [modelA, modelB] = (process.env.AI_TRIAGE_MODELS || "sonnet,opus").split(",").map((m) => m.trim());
  if (!modelA || !modelB || modelA === modelB) throw new Error("AI_TRIAGE_MODELS must name two different Claude models");
  const first = makeClaudeProvider(undefined, { model: modelA, name: `claude-${modelA}` });
  const second = makeClaudeProvider(undefined, { model: modelB, name: `claude-${modelB}` });

  const mode = source ? `source-${source.replace(/[^a-z0-9]+/gi, "-")}` : "proposals";
  mkdirSync("data", { recursive: true });
  // Dry runs and real runs keep separate logs; a run skips what its own log
  // already decided (errors are retried).
  const logFile = `data/claude-check-${mode}${apply ? "" : "-dryrun"}.jsonl`;
  // Verdicts from items whose database step failed are reused, not re-asked.
  const { decided, prior } = readCheckLog(existsSync(logFile) ? readFileSync(logFile, "utf8").split("\n") : []);

  type Item = { id: string; cand: RawCandidate; proposal?: ReturnType<typeof parseProposals>[number] };
  let items: Item[];
  if (source) {
    const rows = await db.select().from(triviaQuestions).where(and(
      eq(triviaQuestions.source, source), eq(triviaQuestions.isActive, true), eq(triviaQuestions.status, "published"),
    ));
    items = rows.map((r) => ({ id: r.id, cand: {
      interest: r.interest, difficulty: r.difficulty, question: r.question,
      correctAnswer: r.correctAnswer, wrongAnswers: (r.wrongAnswers as string[]) ?? [],
    } }));
  } else {
    items = parseProposals(readFileSync(proposalsFile!, "utf8")).map((p) => ({ id: p.id, proposal: p, cand: {
      interest: p.interest, difficulty: p.difficulty, question: p.question, correctAnswer: p.correctAnswer, wrongAnswers: p.wrongAnswers,
    } }));
  }
  items = items.filter((i) => !decided.has(i.id));
  if (limit > 0) items = items.slice(0, limit);
  console.log(`${apply ? "APPLY" : "DRY-RUN"} ${mode}: ${items.length} to check (${first.name} + ${second.name}); log ${logFile}`);

  const counts: Record<string, number> = { publish: 0, reject: 0, keep: 0, error: 0, skipped: 0 };
  let done = 0;
  await mapLimit(items, Number(process.env.AI_CLAUDE_CONCURRENCY ?? 2), async (item) => {
    let entry: Record<string, unknown> = { id: item.id, at: new Date().toISOString() };
    try {
      const reused = prior.get(item.id);
      const [a, b] = reused
        ? [reused.a, reused.b]
        : await Promise.all([first.verifyAccuracy!(item.cand), second.verifyAccuracy!(item.cand)]);
      const decision = triageDecision(a, b);
      entry = { ...entry, decision, a: { approve: a.approve, confidence: a.confidence, issues: a.issues }, b: { approve: b.approve, confidence: b.confidence, issues: b.issues } };
      counts[decision]++;
      if (apply) {
        if (source) {
          await db.update(triviaQuestions).set(sourceCheckUpdate(decision)).where(eq(triviaQuestions.id, item.id));
          entry.applied = true;
        } else if (decision === "publish") {
          const upd = proposalUpdate(item.proposal!);
          const clash = await db.select({ id: triviaQuestions.id }).from(triviaQuestions)
            .where(and(eq(triviaQuestions.normalizedHash, upd.normalizedHash), ne(triviaQuestions.id, item.id))).limit(1);
          if (clash.length) { entry.applied = false; entry.note = "duplicate of an existing question"; counts.skipped++; }
          else {
            const res = await db.update(triviaQuestions).set(upd)
              .where(and(eq(triviaQuestions.id, item.id), eq(triviaQuestions.isActive, true))).returning({ id: triviaQuestions.id });
            entry.applied = res.length === 1;
            if (!res.length) { entry.note = "question no longer active"; counts.skipped++; }
          }
        } else {
          entry.applied = true; // decided: the fix is not applied
        }
      }
    } catch (e) {
      counts.error++;
      entry = { ...entry, decision: "error", message: String((e as Error)?.message ?? e).slice(0, 200) };
    }
    appendFileSync(logFile, JSON.stringify(entry) + "\n");
    if (++done % 25 === 0) console.log(`  …${done}/${items.length} ${JSON.stringify(counts)}`);
  });

  console.log(`\n=== ${apply ? "APPLIED" : "DRY RUN (no writes)"} ${mode} ===`);
  console.log(JSON.stringify(counts));
  process.exit(0);
}
main().catch((e) => { console.error(e); process.exit(1); });
