#!/usr/bin/env tsx
import { writeFileSync, mkdirSync } from "fs";
import { db } from "../server/db";
import { triviaQuestions, INTERESTS, DIFFICULTIES } from "../shared/schema";
import { and, eq, sql } from "drizzle-orm";
import { MIN_PER_CELL, FLOOR_BY_DIFFICULTY, AI_BATCH_PER_CELL } from "../server/triviaConfig";
import { makeClaudeProvider, makeCodexProvider } from "../server/ai/cliProviders";
import { generateBatch } from "../server/ai/generateBatch";
import { loadSimilarityIndex } from "../server/triviaSimilarityPool";

// Thin cells (below the floor for their difficulty — FLOOR_BY_DIFFICULTY, which
// defaults to MIN_PER_CELL per cell). Pass `onlyInterests` to restrict the sweep
// to specific categories (e.g. the floor categories) instead of all of INTERESTS.
async function thinCells(onlyInterests?: string[]) {
  const rows = await db.select({ interest: triviaQuestions.interest, difficulty: triviaQuestions.difficulty, c: sql<number>`count(*)` })
    .from(triviaQuestions)
    .where(and(eq(triviaQuestions.isActive, true), eq(triviaQuestions.status, "published")))
    .groupBy(triviaQuestions.interest, triviaQuestions.difficulty);
  const counts = new Map(rows.map(r => [`${r.interest}|${r.difficulty}`, Number(r.c)]));
  const filter = onlyInterests && onlyInterests.length ? new Set(onlyInterests) : null;
  const cells: { interest: string; difficulty: string; count: number }[] = [];
  for (const interest of INTERESTS) {
    if (filter && !filter.has(interest)) continue;
    for (const difficulty of DIFFICULTIES) {
      const floor = FLOOR_BY_DIFFICULTY[difficulty] ?? MIN_PER_CELL;
      if ((counts.get(`${interest}|${difficulty}`) ?? 0) < floor) cells.push({ interest, difficulty, count: AI_BATCH_PER_CELL });
    }
  }
  return cells;
}
async function knownHash(hash: string): Promise<boolean> {
  const [r] = await db.select({ id: triviaQuestions.id }).from(triviaQuestions).where(eq(triviaQuestions.normalizedHash, hash)).limit(1);
  return !!r;
}
async function main() {
  // Usage:
  //   (no args)                          → sweep all thin cells across every interest
  //   <Interest> <difficulty> [count] [theme]  → generate one specific cell
  //                                              (optional theme diversifies the
  //                                              prompt + tags, to escape the
  //                                              dedup wall on a near-full cell)
  //   <Interest> [Interest...]           → sweep thin cells for just those interests
  const argv = process.argv.slice(2);
  const [iArg, dArg, nArg, tArg] = argv;
  const isSingleCell = !!iArg && DIFFICULTIES.includes(dArg as (typeof DIFFICULTIES)[number]);
  // Validate requested interests against the canonical list so a typo fails fast
  // (an unknown interest otherwise silently sweeps zero cells).
  const requested = isSingleCell ? [iArg] : argv;
  const unknown = requested.filter((x) => !(INTERESTS as readonly string[]).includes(x));
  if (unknown.length) {
    console.error(`Unknown interest(s): ${unknown.join(", ")}.\nValid: ${INTERESTS.join(", ")}`);
    process.exit(1);
  }
  const cells = isSingleCell
    ? [{ interest: iArg, difficulty: dArg, count: parseInt(nArg) || AI_BATCH_PER_CELL, theme: tArg || undefined }]
    : await thinCells(argv);
  if (cells.length === 0) { console.log("No thin cells — pool meets MIN_PER_CELL."); process.exit(0); }
  console.log(`Generating for ${cells.length} cell(s):`, cells.map(c => `${c.interest}/${c.difficulty}`).join(", "));

  // Topology (env-selectable). Default "claude-dual": Claude only — one Claude
  // model authors, another validates (the project runs on Claude alone since
  // 2026-12-16). Opt-in Codex topologies: "cross" (both models author and
  // cross-verify every candidate) and "gen-validate" (one authors, the other is
  // the sole validator; AI_GENERATOR picks who authors).
  const topologyEnv = (process.env.AI_TOPOLOGY || "claude-dual").toLowerCase();
  const claude = makeClaudeProvider();
  const codex = topologyEnv === "claude-dual" ? null : makeCodexProvider();
  let providers = codex ? [claude, codex] : [claude];
  let sourceLabel: string | undefined;
  // "claude-dual" is a single-vendor variant of gen-validate (Sonnet authors,
  // Opus validates) — it maps to the same gen-validate orchestration, so the
  // batch topology is one of the two generateBatch understands.
  let batchTopology: "cross" | "gen-validate" = topologyEnv === "gen-validate" ? "gen-validate" : "cross";

  if (topologyEnv === "claude-dual") {
    // Single-vendor two-model gen-validate: one Claude model authors, another
    // validates every candidate. BOTH hit the Claude subscription, so the two
    // per-role caps below sum to the live Claude in-flight count — keep it small
    // (sustained high concurrency exhausts the hourly balance). Output is tagged
    // source=ai:opus-validated (single validator) so a later cross-verify sweep
    // can find it.
    batchTopology = "gen-validate";
    const genModel = process.env.AI_GEN_MODEL || "sonnet";
    const valModel = process.env.AI_VALIDATE_MODEL || "opus";
    const genConc = parseInt(process.env.AI_GEN_CONCURRENCY || "", 10) || 1;
    const valConc = parseInt(process.env.AI_VALIDATE_CONCURRENCY || "", 10) || 2;
    const gen = makeClaudeProvider(undefined, { model: genModel, name: `claude-${genModel}`, maxConcurrent: genConc });
    const val = makeClaudeProvider(undefined, { model: valModel, name: `claude-${valModel}`, maxConcurrent: valConc });
    providers = [gen, val];
    sourceLabel = "ai:opus-validated";
    console.log(`Topology: ${gen.name} generates → ${val.name} validates (source=${sourceLabel}, conc ${genConc}/${valConc})`);
  } else if (batchTopology === "gen-validate" && codex) {
    const generator = (process.env.AI_GENERATOR || "claude").toLowerCase();
    if (generator === "codex" || generator === "gpt") {
      providers = [codex, claude]; sourceLabel = "ai:claude-validated";
    } else {
      providers = [claude, codex]; sourceLabel = "ai:codex-validated";
    }
    console.log(`Topology: ${providers[0].name} generates → ${providers[1].name} validates (source=${sourceLabel})`);
  }
  // Reworded copies of questions already in the database are dropped before verification.
  const rewordedCopies = await loadSimilarityIndex();
  const out = await generateBatch({ cells, providers, isKnownHash: knownHash, rewordedCopies, topology: batchTopology, sourceLabel });
  mkdirSync("data", { recursive: true });
  const path = `data/ai-trivia-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
  writeFileSync(path, JSON.stringify({ generatedAt: new Date().toISOString(), questions: out }, null, 2));
  const pub = out.filter(q => q.status === "published").length;
  console.log(`Wrote ${out.length} questions (${pub} published, ${out.length - pub} pending_review) → ${path}`);
  console.log(`Import with: npm run import:trivia:ai ${path}`);
  process.exit(0);
}
main().catch(e => { console.error(e); process.exit(1); });
