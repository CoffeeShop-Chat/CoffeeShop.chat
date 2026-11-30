# Trivia AI Question Generation — Phase 2 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A local, developer-run pipeline that generates trivia questions with **two subscription CLIs** (Claude Code + Codex), has each model **cross-verify the other's** output, classifies results into a tiered publish gate (auto-publish / review queue / drop), writes a validated JSON batch, and imports it — filling the categories the public APIs can't (Art, Gaming, Fitness, Photography, Politics, Anime).

**Architecture:** Pure, unit-tested core (`jsonExtract`, `structuralChecks`, `classify`) under a `QuestionProvider` abstraction with two CLI implementations (`ClaudeCliProvider`, `CodexCliProvider`) that shell out headlessly and are fully **injectable** (a `runner` fn) so tests never touch live subscriptions. An orchestrator composes generate → pre-check → hash-dedup → cross-verify → classify → write `data/` batch. A separate import script loads the batch through the existing `bulkCreateTriviaQuestions` (which already sets `normalizedHash` + `onConflictDoNothing`), preserving `source`/`status`/`meta`. The admin panel's existing trivia endpoints gain a `status` filter + approve/reject so a human clears the `pending_review` tier.

**Tech Stack:** TypeScript, Node `child_process` (CLI spawning), Vitest + supertest, Drizzle (existing storage). External: `claude` CLI 2.1.159 (`claude -p … --output-format json`), `codex` CLI 0.135.0 (`codex exec …`). **No API keys/SDKs.**

**Spec:** `docs/superpowers/specs/2026-06-01-trivia-question-expansion-design.md` (Phase 2). Builds on Phase 1 (#20): `triviaQuestions` has `source`/`normalizedHash`(+UNIQUE)/`status`/`tags`/`meta`; `bulkCreateTriviaQuestions` hashes + `onConflictDoNothing`; `triviaConfig.ts` has `MIN_PER_CELL`; `INTERESTS`/`DIFFICULTIES` in `@shared/schema`.

---

## Conventions
- Tests: `tests/unit/` (pure) and `tests/integration/` (DB, `resetDb` + `createAuthedUser`/admin helpers). Run serially. Single: `npx vitest run <file> -t "name"`.
- **Never call the live `claude`/`codex` CLIs in tests** — inject a fake `runner` (returns canned stdout) or pass mock providers.
- Storage = `export const storage = new DatabaseStorage()`. `db` from `./db`.
- All model output is untrusted: zod/structural-validate + `sanitizeText` before persistence.

## File Structure
- `server/ai/questionProvider.ts` — `RawCandidate`, `Verdict`, `QuestionProvider`, `GenSpec` types/interface.
- `server/ai/jsonExtract.ts` — `extractJsonArray(stdout)`: robust JSON-array extraction from noisy CLI output.
- `server/ai/structuralChecks.ts` — `checkStructure(candidate)`: pure validity (3 wrongs, lengths, correct≠wrongs, no dup options, valid interest/difficulty).
- `server/ai/classify.ts` — `classify(a, b)`: two `Verdict`s → `{ status, source } | { drop: true }`.
- `server/ai/cliProviders.ts` — `runCli` (default spawn) + `ClaudeCliProvider`, `CodexCliProvider` (take an injectable `runner`).
- `server/ai/generateBatch.ts` — orchestrator → writes `data/ai-trivia-<ts>.json`.
- `scripts/generate-trivia-ai.ts` — `npm run generate:trivia:ai` entry.
- `scripts/import-ai-trivia.ts` — `npm run import:trivia:ai` entry.
- `server/triviaConfig.ts` — add AI constants.
- `server/adminRoutes.ts` + `server/storage.ts` — `status` filter on the trivia list + approve/reject.
- Tests: `tests/unit/aiJsonExtract.test.ts`, `tests/unit/aiStructuralChecks.test.ts`, `tests/unit/aiClassify.test.ts`, `tests/unit/aiCliProviders.test.ts`, `tests/unit/aiGenerateBatch.test.ts`, `tests/integration/ai-trivia-admin.test.ts`.

---

### Task 1: AI config constants

**Files:** Modify `server/triviaConfig.ts`

- [ ] **Step 1: Append AI constants**

```typescript
// ── AI generation (Phase 2) ──────────────────────────────────────────────
// Confidence (0–1) both verifiers must meet for auto-publish; below → review queue.
export const AI_PUBLISH_CONFIDENCE = (() => {
  const raw = process.env.AI_PUBLISH_CONFIDENCE;
  const n = raw ? parseFloat(raw) : NaN;
  return Number.isFinite(n) ? n : 0.85;
})();

// Candidates to request per (interest × difficulty) cell per generation run.
export const AI_BATCH_PER_CELL = intEnv('AI_BATCH_PER_CELL', 10);

// CLI commands/models (overridable). The generator shells out to these.
export const AI_CLAUDE_MODEL = process.env.AI_CLAUDE_MODEL || 'claude-sonnet-4-6';
export const AI_CODEX_MODEL = process.env.AI_CODEX_MODEL || 'gpt-5.1-codex';
```
> `intEnv` already exists in this file (from Phase 1).

- [ ] **Step 2: Verify & commit**

Run: `npm run check` → PASS
```bash
git add server/triviaConfig.ts
git commit -m "feat(ai-trivia): add AI generation config constants"
```

---

### Task 2: JSON-array extraction from noisy CLI output (TDD)

**Files:** Create `server/ai/jsonExtract.ts`; Test `tests/unit/aiJsonExtract.test.ts`

The CLIs emit agent chatter/log lines around the JSON. We need the first valid top-level JSON array.

- [ ] **Step 1: Write the failing test**

```typescript
import { describe, it, expect } from "vitest";
import { extractJsonArray } from "../../server/ai/jsonExtract";

describe("extractJsonArray", () => {
  it("extracts a clean array", () => {
    expect(extractJsonArray('[{"a":1}]')).toEqual([{ a: 1 }]);
  });
  it("ignores leading/trailing chatter", () => {
    expect(extractJsonArray('Sure! Here you go:\n[{"q":"x"}]\nDone.')).toEqual([{ q: "x" }]);
  });
  it("handles a ```json fenced block", () => {
    expect(extractJsonArray("```json\n[1,2,3]\n```")).toEqual([1, 2, 3]);
  });
  it("handles nested brackets inside strings/objects", () => {
    const out = extractJsonArray('noise [{"opts":["a","b"],"n":[1,[2]]}] tail');
    expect(out).toEqual([{ opts: ["a", "b"], n: [1, [2]] }]);
  });
  it("throws on no array present", () => {
    expect(() => extractJsonArray("no json here")).toThrow();
  });
});
```

- [ ] **Step 2: Run → FAIL**
Run: `npx vitest run tests/unit/aiJsonExtract.test.ts`

- [ ] **Step 3: Implement**

```typescript
// server/ai/jsonExtract.ts
// Extract the first top-level JSON array from noisy CLI stdout. Scans for a '['
// then matches to its balanced ']' (respecting strings/escapes) and JSON.parses.
export function extractJsonArray<T = unknown>(stdout: string): T[] {
  // Prefer a fenced ```json block if present.
  const fence = stdout.match(/```(?:json)?\s*([\s\S]*?)```/);
  const haystack = fence ? fence[1] : stdout;
  const start = haystack.indexOf("[");
  if (start === -1) throw new Error("extractJsonArray: no '[' found in output");
  let depth = 0, inStr = false, esc = false;
  for (let i = start; i < haystack.length; i++) {
    const c = haystack[i];
    if (inStr) {
      if (esc) esc = false;
      else if (c === "\\") esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === "[") depth++;
    else if (c === "]") {
      depth--;
      if (depth === 0) {
        const slice = haystack.slice(start, i + 1);
        const parsed = JSON.parse(slice);
        if (!Array.isArray(parsed)) throw new Error("extractJsonArray: not an array");
        return parsed as T[];
      }
    }
  }
  throw new Error("extractJsonArray: unbalanced array brackets");
}
```

- [ ] **Step 4: Run → PASS** (5 tests). **Step 5: Commit**
```bash
git add server/ai/jsonExtract.ts tests/unit/aiJsonExtract.test.ts
git commit -m "feat(ai-trivia): robust JSON-array extraction from CLI output (TDD)"
```

---

### Task 3: Structural validators (TDD)

**Files:** Create `server/ai/structuralChecks.ts`; Test `tests/unit/aiStructuralChecks.test.ts`

- [ ] **Step 1: Write the failing test**

```typescript
import { describe, it, expect } from "vitest";
import { checkStructure } from "../../server/ai/structuralChecks";

const ok = {
  interest: "Gaming", difficulty: "easy",
  question: "Which company created the PlayStation?",
  correctAnswer: "Sony", wrongAnswers: ["Microsoft", "Nintendo", "Sega"],
};

describe("checkStructure", () => {
  it("accepts a well-formed candidate", () => {
    expect(checkStructure(ok).valid).toBe(true);
  });
  it("rejects wrong number of wrong answers", () => {
    expect(checkStructure({ ...ok, wrongAnswers: ["A", "B"] }).valid).toBe(false);
  });
  it("rejects when correct answer is among the wrongs (case/space-insensitive)", () => {
    expect(checkStructure({ ...ok, wrongAnswers: [" sony ", "B", "C"] }).valid).toBe(false);
  });
  it("rejects duplicate options", () => {
    expect(checkStructure({ ...ok, wrongAnswers: ["Sega", "Sega", "Nintendo"] }).valid).toBe(false);
  });
  it("rejects an invalid interest or difficulty", () => {
    expect(checkStructure({ ...ok, interest: "Cooking" }).valid).toBe(false);
    expect(checkStructure({ ...ok, difficulty: "trivial" }).valid).toBe(false);
  });
  it("rejects too-short question or empty answers", () => {
    expect(checkStructure({ ...ok, question: "huh?" }).valid).toBe(false);
    expect(checkStructure({ ...ok, correctAnswer: "" }).valid).toBe(false);
  });
});
```

- [ ] **Step 2: Run → FAIL**

- [ ] **Step 3: Implement**

```typescript
// server/ai/structuralChecks.ts
import { INTERESTS, DIFFICULTIES } from "@shared/schema";

export interface CandidateShape {
  interest: string; difficulty: string; question: string;
  correctAnswer: string; wrongAnswers: string[];
}

const norm = (s: string) => s.trim().toLowerCase();

export function checkStructure(c: any): { valid: boolean; reason?: string } {
  if (!c || typeof c !== "object") return { valid: false, reason: "not an object" };
  if (!(INTERESTS as readonly string[]).includes(c.interest)) return { valid: false, reason: "invalid interest" };
  if (!(DIFFICULTIES as readonly string[]).includes(c.difficulty)) return { valid: false, reason: "invalid difficulty" };
  if (typeof c.question !== "string" || c.question.trim().length < 10 || c.question.length > 500)
    return { valid: false, reason: "question length" };
  if (typeof c.correctAnswer !== "string" || c.correctAnswer.trim().length < 1 || c.correctAnswer.length > 200)
    return { valid: false, reason: "correct length" };
  if (!Array.isArray(c.wrongAnswers) || c.wrongAnswers.length !== 3) return { valid: false, reason: "need exactly 3 wrong" };
  if (!c.wrongAnswers.every((w: any) => typeof w === "string" && w.trim().length >= 1 && w.length <= 200))
    return { valid: false, reason: "wrong length" };
  const all = [c.correctAnswer, ...c.wrongAnswers].map(norm);
  if (new Set(all).size !== all.length) return { valid: false, reason: "duplicate/overlapping options" };
  return { valid: true };
}
```

- [ ] **Step 4: Run → PASS**. **Step 5: Commit**
```bash
git add server/ai/structuralChecks.ts tests/unit/aiStructuralChecks.test.ts
git commit -m "feat(ai-trivia): structural candidate validators (TDD)"
```

---

### Task 4: Tiered classification (TDD)

**Files:** Create `server/ai/classify.ts`; Test `tests/unit/aiClassify.test.ts`

- [ ] **Step 1: Write the failing test**

```typescript
import { describe, it, expect } from "vitest";
import { classify, type Verdict } from "../../server/ai/classify";

const v = (approve: boolean, confidence: number): Verdict => ({ approve, confidence, issues: [] });

describe("classify", () => {
  it("both approve high-confidence → published/ai:consensus", () => {
    expect(classify(v(true, 0.95), v(true, 0.9))).toEqual({ status: "published", source: "ai:consensus" });
  });
  it("both approve but one low-confidence → pending_review", () => {
    expect(classify(v(true, 0.95), v(true, 0.6))).toEqual({ status: "pending_review", source: "ai:consensus" });
  });
  it("disagree → pending_review", () => {
    expect(classify(v(true, 0.95), v(false, 0.9))).toEqual({ status: "pending_review", source: "ai:consensus" });
  });
  it("both reject → drop", () => {
    expect(classify(v(false, 0.9), v(false, 0.8))).toEqual({ drop: true });
  });
});
```

- [ ] **Step 2: Run → FAIL**

- [ ] **Step 3: Implement**

```typescript
// server/ai/classify.ts
import { AI_PUBLISH_CONFIDENCE } from "../triviaConfig";

export interface Verdict { approve: boolean; confidence: number; issues: string[]; }
export type Classification = { status: "published" | "pending_review"; source: string } | { drop: true };

/** Two cross-verification verdicts → publish tier (spec §5.2). */
export function classify(a: Verdict, b: Verdict): Classification {
  if (!a.approve && !b.approve) return { drop: true };
  const bothApprove = a.approve && b.approve;
  const highConf = a.confidence >= AI_PUBLISH_CONFIDENCE && b.confidence >= AI_PUBLISH_CONFIDENCE;
  if (bothApprove && highConf) return { status: "published", source: "ai:consensus" };
  return { status: "pending_review", source: "ai:consensus" };
}
```

- [ ] **Step 4: Run → PASS**. **Step 5: Commit**
```bash
git add server/ai/classify.ts tests/unit/aiClassify.test.ts
git commit -m "feat(ai-trivia): tiered verdict→status classification (TDD)"
```

---

### Task 5: Provider interface + types

**Files:** Create `server/ai/questionProvider.ts`

- [ ] **Step 1: Create the module**

```typescript
// server/ai/questionProvider.ts
import type { Verdict } from "./classify";
import type { CandidateShape } from "./structuralChecks";

export interface GenSpec { interest: string; difficulty: string; count: number; theme?: string; }
export type RawCandidate = CandidateShape & { explanation?: string };

/** A question source/verifier. Implemented now by the two subscription CLIs;
 *  the same interface admits a future metered-API provider (the spec's hook). */
export interface QuestionProvider {
  readonly name: string; // 'claude' | 'gpt'
  generate(spec: GenSpec): Promise<RawCandidate[]>;
  verify(candidate: RawCandidate): Promise<Verdict>;
}
```

- [ ] **Step 2: `npm run check` → PASS. Commit**
```bash
git add server/ai/questionProvider.ts
git commit -m "feat(ai-trivia): QuestionProvider abstraction (CLI now, API-hook later)"
```

---

### Task 6: CLI providers with injectable runner (TDD)

**Files:** Create `server/ai/cliProviders.ts`; Test `tests/unit/aiCliProviders.test.ts`

- [ ] **Step 1: Write the failing test** (injects a fake runner — no live CLI)

```typescript
import { describe, it, expect } from "vitest";
import { makeClaudeProvider, makeCodexProvider, type CliRunner } from "../../server/ai/cliProviders";

// Fake runner returns canned stdout per call.
function fakeRunner(outputs: string[]): CliRunner {
  let i = 0;
  return async () => outputs[Math.min(i++, outputs.length - 1)];
}

const candidates = JSON.stringify([{
  interest: "Gaming", difficulty: "easy", question: "Who makes Mario?",
  correctAnswer: "Nintendo", wrongAnswers: ["Sony", "Sega", "Microsoft"],
}]);
const verdict = JSON.stringify([{ approve: true, confidence: 0.9, issues: [] }]);

describe("CLI providers", () => {
  it("claude provider generates from CLI stdout (parsing .result envelope)", async () => {
    // claude -p --output-format json wraps output in {result: "..."}; runner returns that envelope string.
    const envelope = JSON.stringify({ type: "result", result: candidates });
    const p = makeClaudeProvider(fakeRunner([envelope]));
    const out = await p.generate({ interest: "Gaming", difficulty: "easy", count: 1 });
    expect(out[0].correctAnswer).toBe("Nintendo");
  });
  it("codex provider generates from raw stdout", async () => {
    const p = makeCodexProvider(fakeRunner([`chatter\n${candidates}\nbye`]));
    const out = await p.generate({ interest: "Gaming", difficulty: "easy", count: 1 });
    expect(out).toHaveLength(1);
  });
  it("verify returns a structured verdict", async () => {
    const p = makeCodexProvider(fakeRunner([verdict]));
    const v = await p.verify({ interest: "Gaming", difficulty: "easy", question: "q", correctAnswer: "a", wrongAnswers: ["b","c","d"] });
    expect(v.approve).toBe(true);
    expect(v.confidence).toBe(0.9);
  });
});
```

- [ ] **Step 2: Run → FAIL**

- [ ] **Step 3: Implement**

```typescript
// server/ai/cliProviders.ts
import { execFile } from "child_process";
import { AI_CLAUDE_MODEL, AI_CODEX_MODEL } from "../triviaConfig";
import { extractJsonArray } from "./jsonExtract";
import type { QuestionProvider, GenSpec, RawCandidate } from "./questionProvider";
import type { Verdict } from "./classify";

/** Runs a CLI with a prompt, returns stdout. Injectable for tests. */
export type CliRunner = (prompt: string) => Promise<string>;

function spawnRunner(cmd: string, baseArgs: string[]): CliRunner {
  return (prompt: string) => new Promise<string>((resolve, reject) => {
    execFile(cmd, [...baseArgs, prompt], { maxBuffer: 20 * 1024 * 1024, timeout: 180_000 },
      (err, stdout) => err ? reject(err) : resolve(stdout));
  });
}

function genPrompt(spec: GenSpec): string {
  return [
    `Generate ${spec.count} multiple-choice trivia questions for the category "${spec.interest}" at "${spec.difficulty}" difficulty`,
    spec.theme ? `themed around "${spec.theme}"` : "",
    `Output ONLY a JSON array, no prose. Each item:`,
    `{"interest":"${spec.interest}","difficulty":"${spec.difficulty}","question":"...","correctAnswer":"...","wrongAnswers":["..","..",".."],"explanation":"why the answer is correct"}`,
    `Exactly 3 wrong answers, all plausible but clearly incorrect; the correct answer must be unambiguously the only correct option.`,
  ].filter(Boolean).join(" ");
}

function verifyPrompt(c: RawCandidate): string {
  return [
    `Fact-check this trivia question. Is the correct answer factually right AND the only correct option, are the wrong answers clearly incorrect, and is it appropriate for "${c.interest}"/"${c.difficulty}"?`,
    `Question: ${c.question}`,
    `Claimed correct: ${c.correctAnswer}`,
    `Wrong options: ${c.wrongAnswers.join(" | ")}`,
    `Output ONLY a JSON array with one object: [{"approve":true|false,"confidence":0..1,"issues":["..."]}]`,
  ].join("\n");
}

function makeProvider(name: string, runner: CliRunner, unwrap: (s: string) => string): QuestionProvider {
  return {
    name,
    async generate(spec) {
      const out = unwrap(await runner(genPrompt(spec)));
      return extractJsonArray<RawCandidate>(out);
    },
    async verify(candidate) {
      const out = unwrap(await runner(verifyPrompt(candidate)));
      const [v] = extractJsonArray<Verdict>(out);
      // Defensive defaults — never trust shape.
      return { approve: !!v?.approve, confidence: typeof v?.confidence === "number" ? v.confidence : 0,
               issues: Array.isArray(v?.issues) ? v.issues : [] };
    },
  };
}

// claude -p --output-format json wraps the assistant text in {result: "..."}.
function claudeUnwrap(stdout: string): string {
  try { const env = JSON.parse(stdout); if (env && typeof env.result === "string") return env.result; } catch { /* not an envelope */ }
  return stdout;
}
const codexUnwrap = (s: string) => s;

export function makeClaudeProvider(runner?: CliRunner): QuestionProvider {
  return makeProvider("claude", runner ?? spawnRunner("claude", ["-p", "--output-format", "json", "--model", AI_CLAUDE_MODEL]), claudeUnwrap);
}
export function makeCodexProvider(runner?: CliRunner): QuestionProvider {
  return makeProvider("gpt", runner ?? spawnRunner("codex", ["exec", "--model", AI_CODEX_MODEL]), codexUnwrap);
}
```
> Default runners shell out to the real CLIs (used only by the generation script). Tests always pass a fake runner. Exact flag wiring (`-p`/`--output-format json` for claude; `exec` for codex) is calibrated for real in Task 11.

- [ ] **Step 4: Run → PASS** (3 tests). **Step 5: `npm run check` → PASS. Commit**
```bash
git add server/ai/cliProviders.ts tests/unit/aiCliProviders.test.ts
git commit -m "feat(ai-trivia): Claude/Codex CLI providers with injectable runner (TDD)"
```

---

### Task 7: Generation orchestrator (TDD with mock providers)

**Files:** Create `server/ai/generateBatch.ts`; Test `tests/unit/aiGenerateBatch.test.ts`

- [ ] **Step 1: Write the failing test** (mock providers — pure, no CLI, no DB)

```typescript
import { describe, it, expect } from "vitest";
import { generateBatch } from "../../server/ai/generateBatch";
import type { QuestionProvider, RawCandidate } from "../../server/ai/questionProvider";

const good: RawCandidate = {
  interest: "Gaming", difficulty: "easy", question: "Who makes the Xbox?",
  correctAnswer: "Microsoft", wrongAnswers: ["Sony", "Nintendo", "Sega"],
};
const malformed: RawCandidate = { ...good, question: "x", wrongAnswers: ["a", "b"] as any };

function provider(name: string, gen: RawCandidate[], approve: boolean, conf: number): QuestionProvider {
  return {
    name,
    generate: async () => gen,
    verify: async () => ({ approve, confidence: conf, issues: [] }),
  };
}

describe("generateBatch", () => {
  it("publishes consensus-approved, drops malformed, dedups, records meta", async () => {
    const a = provider("claude", [good, malformed], true, 0.95);
    const b = provider("gpt", [good], true, 0.95); // b also generates `good` (dup) → deduped
    const seenHashes = new Set<string>();
    const out = await generateBatch({
      cells: [{ interest: "Gaming", difficulty: "easy", count: 2 }],
      providers: [a, b],
      isKnownHash: (h) => seenHashes.has(h),
    });
    // malformed dropped; the single unique `good` published once
    expect(out.length).toBe(1);
    expect(out[0].status).toBe("published");
    expect(out[0].source).toBe("ai:consensus");
    expect(out[0].normalizedHash).toMatch(/^[a-f0-9]{64}$/);
    expect(out[0].meta.verdicts).toHaveLength(2);
  });

  it("routes a low-confidence verdict to pending_review", async () => {
    const a = provider("claude", [good], true, 0.95);
    const b = provider("gpt", [], true, 0.5); // b verifies low
    const out = await generateBatch({
      cells: [{ interest: "Gaming", difficulty: "easy", count: 1 }],
      providers: [a, b],
      isKnownHash: () => false,
    });
    expect(out[0].status).toBe("pending_review");
  });
});
```

- [ ] **Step 2: Run → FAIL**

- [ ] **Step 3: Implement**

```typescript
// server/ai/generateBatch.ts
import { hashQuestion } from "../triviaDeduplication";
import { checkStructure } from "./structuralChecks";
import { classify, type Verdict } from "./classify";
import type { QuestionProvider, GenSpec, RawCandidate } from "./questionProvider";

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
}

/**
 * Generate → structural pre-check → hash-dedup (vs known + within batch) →
 * cross-verify (each candidate verified by the OTHER provider) → classify.
 * Pure orchestration: providers + dedup are injected, so this is unit-testable
 * with no CLI/DB. Returns rows ready for import (published or pending_review).
 */
export async function generateBatch(input: GenerateBatchInput): Promise<PreparedQuestion[]> {
  const [pa, pb] = input.providers;
  const out: PreparedQuestion[] = [];
  const batchHashes = new Set<string>();

  for (const cell of input.cells) {
    // Both providers generate; tag each candidate with its author.
    const authored: { c: RawCandidate; by: string; verifier: QuestionProvider }[] = [];
    for (const [gen, ver] of [[pa, pb], [pb, pa]] as const) {
      for (const c of await gen.generate(cell)) authored.push({ c, by: gen.name, verifier: ver });
    }

    for (const { c, by, verifier } of authored) {
      if (!checkStructure(c).valid) continue;
      const hash = hashQuestion(c.question);
      if (batchHashes.has(hash) || await input.isKnownHash(hash)) continue;
      // Cross-verify: the OTHER provider verifies the author's candidate.
      const otherVerdict = await verifier.verify(c);
      // Author self-confidence is implied; we require the cross-verifier + author-side check.
      // Use a second verdict from the author-side provider for symmetry.
      const authorVerdict = await (by === pa.name ? pa : pb).verify(c);
      const cls = classify(otherVerdict, authorVerdict);
      if ("drop" in cls) continue;
      batchHashes.add(hash);
      out.push({
        interest: c.interest, difficulty: c.difficulty, question: c.question,
        correctAnswer: c.correctAnswer, wrongAnswers: c.wrongAnswers,
        source: cls.source, status: cls.status, normalizedHash: hash, tags: cell.theme ? [cell.theme] : [],
        meta: { generatedBy: by, explanation: c.explanation,
                verdicts: [{ by: verifier.name, verdict: otherVerdict }, { by, verdict: authorVerdict }] },
      });
    }
  }
  return out;
}
```
> Note the test's expectations match this: `good` from provider a is verified by b (cross) + a (author) → both 0.95 → published; provider b also generates `good` but it's deduped by hash; `malformed` fails `checkStructure`. The low-confidence test: a generates `good`, cross-verifier b returns 0.5 → pending_review.

- [ ] **Step 4: Run → PASS** (2 tests). **Step 5: `npm run check` → PASS. Commit**
```bash
git add server/ai/generateBatch.ts tests/unit/aiGenerateBatch.test.ts
git commit -m "feat(ai-trivia): generation orchestrator (generate→precheck→dedup→cross-verify→classify) (TDD)"
```

---

### Task 8: Generation script (entry point)

**Files:** Create `scripts/generate-trivia-ai.ts`; Modify `package.json`

- [ ] **Step 1: Create the script**

```typescript
#!/usr/bin/env tsx
// Local generation run (uses your Claude + Codex subscriptions via their CLIs).
// Targets the thinnest (interest × difficulty) cells and writes a JSON batch to data/.
// Usage: npm run generate:trivia:ai            (auto-targets cells under MIN_PER_CELL)
//        npm run generate:trivia:ai Anime hard 10
import { writeFileSync, mkdirSync } from "fs";
import { db } from "../server/db";
import { triviaQuestions, INTERESTS, DIFFICULTIES } from "../shared/schema";
import { and, eq, sql } from "drizzle-orm";
import { MIN_PER_CELL, AI_BATCH_PER_CELL } from "../server/triviaConfig";
import { makeClaudeProvider, makeCodexProvider } from "../server/ai/cliProviders";
import { generateBatch } from "../server/ai/generateBatch";

async function thinCells() {
  const rows = await db.select({ interest: triviaQuestions.interest, difficulty: triviaQuestions.difficulty,
      c: sql<number>`count(*)` })
    .from(triviaQuestions)
    .where(and(eq(triviaQuestions.isActive, true), eq(triviaQuestions.status, "published")))
    .groupBy(triviaQuestions.interest, triviaQuestions.difficulty);
  const counts = new Map(rows.map(r => [`${r.interest}|${r.difficulty}`, Number(r.c)]));
  const cells: { interest: string; difficulty: string; count: number }[] = [];
  for (const interest of INTERESTS) for (const difficulty of DIFFICULTIES) {
    const have = counts.get(`${interest}|${difficulty}`) ?? 0;
    if (have < MIN_PER_CELL) cells.push({ interest, difficulty, count: AI_BATCH_PER_CELL });
  }
  return cells;
}

async function knownHash(hash: string): Promise<boolean> {
  const [r] = await db.select({ id: triviaQuestions.id }).from(triviaQuestions)
    .where(eq(triviaQuestions.normalizedHash, hash)).limit(1);
  return !!r;
}

async function main() {
  const [iArg, dArg, nArg] = process.argv.slice(2);
  const cells = iArg && dArg
    ? [{ interest: iArg, difficulty: dArg, count: parseInt(nArg) || AI_BATCH_PER_CELL }]
    : await thinCells();
  if (cells.length === 0) { console.log("No thin cells — pool meets MIN_PER_CELL."); process.exit(0); }
  console.log(`Generating for ${cells.length} cell(s):`, cells.map(c => `${c.interest}/${c.difficulty}`).join(", "));

  const out = await generateBatch({
    cells, providers: [makeClaudeProvider(), makeCodexProvider()], isKnownHash: knownHash,
  });

  mkdirSync("data", { recursive: true });
  const path = `data/ai-trivia-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
  writeFileSync(path, JSON.stringify({ generatedAt: new Date().toISOString(), questions: out }, null, 2));
  const pub = out.filter(q => q.status === "published").length;
  console.log(`Wrote ${out.length} questions (${pub} published, ${out.length - pub} pending_review) → ${path}`);
  console.log(`Import with: npm run import:trivia:ai ${path}`);
  process.exit(0);
}
main().catch(e => { console.error(e); process.exit(1); });
```

- [ ] **Step 2: Add npm script** in `package.json`:
```json
"generate:trivia:ai": "tsx scripts/generate-trivia-ai.ts",
```

- [ ] **Step 3: `npm run check` → PASS** (do NOT run it — it calls live CLIs; calibration is Task 11). **Commit**
```bash
git add scripts/generate-trivia-ai.ts package.json
git commit -m "feat(ai-trivia): generation runner script (targets thin cells → data/ batch)"
```

---

### Task 9: Import script (TDD on the import path)

**Files:** Create `scripts/import-ai-trivia.ts`; Test `tests/integration/ai-trivia-admin.test.ts`; (verify storage preserves source/status/meta)

- [ ] **Step 1: Write the failing integration test**

```typescript
import { describe, it, expect, beforeEach } from "vitest";
import { storage } from "../../server/storage";
import { resetDb } from "../helpers/testDb";
import { importAiTrivia } from "../../scripts/import-ai-trivia";

beforeEach(async () => { await resetDb(); });

describe("importAiTrivia", () => {
  it("inserts with source/status/meta and dedups via hash", async () => {
    const batch = { questions: [
      { interest: "Anime", difficulty: "easy", question: "Who is the main character of Naruto?",
        correctAnswer: "Naruto Uzumaki", wrongAnswers: ["Sasuke", "Sakura", "Kakashi"],
        source: "ai:consensus", status: "published", tags: [],
        meta: { generatedBy: "claude", verdicts: [] } },
      { interest: "Anime", difficulty: "easy", question: "who is the main character of naruto",  // dup
        correctAnswer: "Naruto Uzumaki", wrongAnswers: ["A", "B", "C"],
        source: "ai:gpt", status: "pending_review", tags: [], meta: {} },
    ]};
    const res = await importAiTrivia(batch as any);
    expect(res.inserted).toBe(1);
    const stats = await storage.getQuestionStats();
    expect(stats.total).toBe(1);
    const got = await storage.getRandomQuestion("Anime", "easy"); // servable (published) only
    expect(got?.source).toBe("ai:consensus");
    expect(got?.status).toBe("published");
  });
});
```

- [ ] **Step 2: Run → FAIL**

- [ ] **Step 3: Implement the script as an importable function + CLI**

```typescript
#!/usr/bin/env tsx
import { readFileSync } from "fs";
import { storage } from "../server/storage";
import { sanitizeText } from "../server/security";

export interface AiBatch { questions: any[]; }

/** Insert an AI batch, preserving source/status/meta; dedup handled by storage. */
export async function importAiTrivia(batch: AiBatch): Promise<{ inserted: number; submitted: number }> {
  const rows = batch.questions.map(q => ({
    interest: q.interest, difficulty: q.difficulty,
    question: sanitizeText(q.question, 500),
    correctAnswer: sanitizeText(q.correctAnswer, 200),
    wrongAnswers: (q.wrongAnswers as string[]).map(w => sanitizeText(w, 200)),
    isActive: true,
    source: q.source ?? "ai:consensus",
    status: q.status === "pending_review" ? "pending_review" : "published",
    tags: Array.isArray(q.tags) ? q.tags : [],
    meta: q.meta ?? null,
  }));
  const created = await storage.bulkCreateTriviaQuestions(rows as any);
  return { inserted: created.length, submitted: rows.length };
}

// CLI entry
if (process.argv[1]?.endsWith("import-ai-trivia.ts")) {
  const path = process.argv[2];
  if (!path) { console.error("usage: npm run import:trivia:ai <batch.json>"); process.exit(1); }
  const batch = JSON.parse(readFileSync(path, "utf8"));
  importAiTrivia(batch).then(r => { console.log(`Imported ${r.inserted}/${r.submitted} (rest were duplicates).`); process.exit(0); })
    .catch(e => { console.error(e); process.exit(1); });
}
```
> Confirm `bulkCreateTriviaQuestions` spreads input fields so `source`/`status`/`tags`/`meta` are persisted (it does `{ ...q, id, createdAt, normalizedHash }`). If it strips unknown fields, adjust it to pass them through.

Add npm script: `"import:trivia:ai": "tsx scripts/import-ai-trivia.ts",`

- [ ] **Step 4: Run → PASS**. **Step 5: `npm run check` → PASS. Commit**
```bash
git add scripts/import-ai-trivia.ts package.json tests/integration/ai-trivia-admin.test.ts
git commit -m "feat(ai-trivia): import AI batches with source/status/meta (TDD)"
```

---

### Task 10: Admin review queue (status filter + approve/reject) (TDD)

**Files:** Modify `server/storage.ts`, `server/adminRoutes.ts`; append to `tests/integration/ai-trivia-admin.test.ts`

- [ ] **Step 1: Inspect existing endpoints**
Read `server/adminRoutes.ts` around the trivia block (~lines 800-1030): the GET list handler `GET /api/admin/trivia/questions` (filters interest/difficulty/isActive) and `PUT /api/admin/trivia/questions/:id` (update). Note the storage method the GET uses (e.g. `getTriviaQuestionsAdmin` / a paginated query) and the middleware (`requireAdmin, csrfProtection, apiLimiter`).

- [ ] **Step 2: Write the failing test** (admin auth pattern: mirror an existing admin integration test for how to authenticate as admin; if none, drive the storage layer + a minimal app like the duels route test)

```typescript
// append to tests/integration/ai-trivia-admin.test.ts
import { listTriviaForReview, setTriviaStatus } from "../../server/storage";  // see note below

describe("trivia review queue (storage)", () => {
  it("lists pending_review questions and approve/reject flips status", async () => {
    const q = await storage.createTriviaQuestion({
      interest: "Politics", difficulty: "easy", question: "Who was the first US president?",
      correctAnswer: "George Washington", wrongAnswers: ["Lincoln","Adams","Jefferson"],
      isActive: true, status: "pending_review", source: "ai:consensus",
    } as any);
    const pending = await storage.listTriviaByStatus("pending_review");
    expect(pending.find(p => p.id === q!.id)).toBeTruthy();
    // not servable while pending
    expect(await storage.getRandomQuestion("Politics", "easy")).toBeUndefined();
    // approve
    await storage.setTriviaStatus(q!.id, "published");
    expect((await storage.getRandomQuestion("Politics", "easy"))?.id).toBe(q!.id);
  });
});
```
> Use storage methods (not the HTTP layer) to keep the test simple and avoid admin-session plumbing. Adjust the import to `import { storage }` usage (the named imports above are illustrative — call `storage.listTriviaByStatus` / `storage.setTriviaStatus`).

- [ ] **Step 3: Run → FAIL**

- [ ] **Step 4: Implement storage methods** (add to `IStorage` if it declares trivia methods — it does NOT per Phase 1, so just add to `DatabaseStorage`):

```typescript
async listTriviaByStatus(status: string, limit = 100): Promise<TriviaQuestion[]> {
  return db.select().from(triviaQuestions)
    .where(eq(triviaQuestions.status, status))
    .orderBy(desc(triviaQuestions.createdAt)).limit(limit);
}
async setTriviaStatus(id: string, status: 'published' | 'pending_review' | 'rejected'): Promise<TriviaQuestion | undefined> {
  const [row] = await db.update(triviaQuestions).set({ status }).where(eq(triviaQuestions.id, id)).returning();
  return row || undefined;
}
```

- [ ] **Step 5: Wire admin HTTP endpoints** in `server/adminRoutes.ts`:
- Extend the existing `GET /api/admin/trivia/questions` handler to accept a `status` query param and pass it to the list query (when present, filter by it). If it uses a generic list, add `status` to its filter object.
- Add an approve/reject route (reuses `requireAdmin, csrfProtection, apiLimiter`):
```typescript
app.post('/api/admin/trivia/questions/:id/review', requireAdmin, csrfProtection, apiLimiter, async (req, res) => {
  try {
    const { decision } = req.body as { decision: 'approve' | 'reject' };
    if (decision !== 'approve' && decision !== 'reject') return res.status(400).json({ message: 'decision must be approve|reject' });
    const updated = await storage.setTriviaStatus(req.params.id, decision === 'approve' ? 'published' : 'rejected');
    if (!updated) return res.status(404).json({ message: 'Question not found' });
    const admin = (req as any).admin;
    await storage.logAdminAction({ adminId: admin.userId, action: `trivia_${decision}`, targetType: 'trivia_question', targetId: updated.id, details: { status: updated.status }, ipAddress: (req as any).hashedIp });
    res.json({ question: updated });
  } catch (e: any) { res.status(500).json({ message: e?.message || 'Review failed' }); }
});
```
(Editing a pending question before approve uses the existing `PUT /api/admin/trivia/questions/:id`.)

- [ ] **Step 6: Run → PASS**; `npm run check` → PASS. **Commit**
```bash
git add server/storage.ts server/adminRoutes.ts tests/integration/ai-trivia-admin.test.ts
git commit -m "feat(ai-trivia): admin review queue — status filter + approve/reject (TDD)"
```

---

### Task 11: Calibration (manual — real CLI run)

**Files:** none (operational); may tweak prompts in `server/ai/cliProviders.ts`

> This is the one step that uses live subscriptions. It confirms the headless flags + output parsing against the real CLIs and tunes prompts. Run by a developer with `claude`/`codex` authenticated.

- [ ] **Step 1: Smoke each CLI's headless output shape**
Run and inspect:
```bash
claude -p 'Output ONLY a JSON array: [{"x":1}]' --output-format json
codex exec 'Output ONLY a JSON array: [{"x":1}]'
```
Confirm: claude returns an envelope with `.result` containing the text (the `claudeUnwrap` handles it); codex prints the array amid chatter (the `extractJsonArray` handles it). If claude's envelope shape differs (e.g. `.result` is structured), adjust `claudeUnwrap`. If codex needs an approval/sandbox flag to run non-interactively, add it to `makeCodexProvider`'s baseArgs (e.g. a `--full-auto`/`--skip-git-repo-check`-style flag per `codex exec --help`).

- [ ] **Step 2: Generate one thin cell**
```bash
npm run generate:trivia:ai Anime easy 5
```
Inspect the written `data/ai-trivia-*.json`: are questions well-formed, correctly classified, deduped? Tune `genPrompt`/`verifyPrompt` wording and `AI_PUBLISH_CONFIDENCE` if needed; re-run.

- [ ] **Step 3: Import + review**
```bash
npm run import:trivia:ai data/ai-trivia-<ts>.json
npm run trivia:stats   # confirm the cell moved toward MIN_PER_CELL
```
Spot-check `pending_review` items via the admin panel; approve/reject a few.

- [ ] **Step 4: Commit any prompt tweaks**
```bash
git add server/ai/cliProviders.ts server/triviaConfig.ts
git commit -m "chore(ai-trivia): calibrate generation/verification prompts against live CLIs" || echo "no tweaks needed"
```

---

### Task 12: Docs + full verification

**Files:** docs + verification

- [ ] **Step 1: Docs**
- `docs/01_development/06_api_and_websocket.md` — the admin review endpoints (`GET …?status=`, `POST …/:id/review`).
- `docs/01_development/02_repo_structure.md` — `server/ai/*`, the two scripts.
- `CLAUDE.md` — new scripts (`generate:trivia:ai`, `import:trivia:ai`), the AI env vars (`AI_PUBLISH_CONFIDENCE`, `AI_BATCH_PER_CELL`, `AI_CLAUDE_MODEL`, `AI_CODEX_MODEL`), and a short **AI generation runbook** (subscriptions + CLIs required locally; generate → review batch → import; never runs server-side).
- Spec/trivia KB: note Phase 2 delivered.

- [ ] **Step 2: Full verification**
Run: `npm run check` → PASS · `npm run lint` → 0 errors · `npm test` → all pass (new unit + integration; CLI never called live).

- [ ] **Step 3: Commit**
```bash
git add docs CLAUDE.md
git commit -m "docs(ai-trivia): document Phase 2 generation pipeline, scripts, env, runbook"
```

---

## Self-Review Notes (spec §5 coverage)
- Two providers generate + cross-verify → Tasks 5, 6, 7. Subscription CLIs (no API) → Task 6. API-hook abstraction → Task 5.
- Cheap pre-checks + hash dedup before verify → Tasks 3, 7. Tiered publish → Task 4 (+ wired in 7).
- JSON batch output → Tasks 7, 8. Import with source/status/meta → Task 9. Admin review queue → Task 10.
- Target thin cells from coverage floors → Task 8. Calibration → Task 11. Tests mock the CLI throughout (Tasks 6, 7) → live only in Task 11.
- Docs → Task 12.

**Deferred (Phase 3):** staleness rotation, themed-pack/daily-challenge UI (Claude Design). `tags` is populated by generation here when a theme is given; the surfacing UI is Phase 3.

## Open Questions (resolve during Task 11)
1. Exact `codex exec` flags for fully non-interactive, sandbox-free text output (the `--help` showed approval/sandbox options) — pin in `makeCodexProvider`.
2. Whether `claude -p --output-format json`'s `.result` is always a plain string for our prompts (vs structured) — `claudeUnwrap` assumes string; adjust if needed.
3. Real throughput/quality of each model per category → tune `AI_BATCH_PER_CELL` and prompts.
