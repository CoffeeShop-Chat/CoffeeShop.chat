import { spawn } from "child_process";
import { AI_CLAUDE_MODEL, AI_CODEX_MODEL, AI_CLAUDE_CONCURRENCY, AI_CODEX_CONCURRENCY } from "../triviaConfig";
import { createLimiter } from "./concurrency";
import { extractJsonArray } from "./jsonExtract";
import type { QuestionProvider, GenSpec, RawCandidate } from "./questionProvider";
import type { Verdict } from "./classify";

/** Runs a CLI with a prompt, returns stdout. Injectable for tests. */
export type CliRunner = (prompt: string) => Promise<string>;

// Cap accumulated stdout so a runaway agentic session can't grow the buffer
// unboundedly (matches the old execFile maxBuffer rail). 20MB is far more than
// any legitimate batch of questions.
const MAX_OUTPUT_BYTES = 20 * 1024 * 1024;

function spawnRunner(cmd: string, baseArgs: string[]): CliRunner {
  return (prompt: string) => new Promise<string>((resolve, reject) => {
    const child = spawn(cmd, [...baseArgs, prompt], { timeout: 240_000 });
    let out = "", err = "", overflow = false;
    child.stdout.on("data", (d) => {
      out += d.toString();
      if (out.length > MAX_OUTPUT_BYTES && !overflow) { overflow = true; child.kill(); }
    });
    child.stderr.on("data", (d) => { err += d.toString(); });
    child.on("error", reject);
    child.on("close", (code, signal) => {
      // A non-null signal means the child was killed (timeout via spawn's
      // `timeout` option, or our overflow kill) rather than exiting cleanly —
      // don't treat whatever partial bytes we have as a usable answer.
      if (overflow) return reject(new Error(`${cmd} output exceeded ${MAX_OUTPUT_BYTES} bytes`));
      if (signal) return reject(new Error(`${cmd} killed by ${signal} (likely 240s timeout): ${err.slice(0, 200)}`));
      // Clean exit: resolve with stdout when we got output (the parser decides
      // if it's usable); reject only on a hard failure with no output.
      if (out.trim().length > 0) resolve(out);
      else reject(new Error(`${cmd} produced no output (exit ${code}): ${err.slice(0, 200)}`));
    });
    // CRITICAL: close stdin. `codex exec` reads stdin as "additional input" and
    // blocks indefinitely if it's an open, never-ended pipe (as with a plain
    // spawn), which previously caused timeouts + empty output.
    child.stdin.end();
  });
}

// Prompts are framed as a natural authoring/review task. Terse imperatives like
// "Output ONLY a JSON array: [..]" with an embedded literal array trip Claude
// Code's prompt-injection defense (it refuses), so we describe the desired JSON
// shape in prose and pin the exact field values instead of embedding an example.
/**
 * Who a question at each difficulty is for. Stated to both the author and the
 * checker so they judge against the same player. Without it, "hard" drifted to
 * specialist scholarship (the first Philosophy refill, 2026-12-11) and some
 * medium questions read like exam papers; easy questions carried joke wrong
 * answers (652 of 4,305 rewritten on 2026-12-16).
 */
export const DIFFICULTY_AUDIENCE: Record<string, string> = {
  easy: "Easy means most casual players know the answer or can work it out: everyday, famous facts, not specialist knowledge.",
  medium: "Medium means a regular trivia player who follows the topic has a fair chance: well-known works, people, ideas and events, not specialist or textbook detail.",
  hard: "Hard means challenging for a well-read general trivia player, yet still about famous works, people, ideas and examples: not specialist scholarship, obscure minor figures or untranslated technical terms.",
};
const audience = (difficulty: string) => DIFFICULTY_AUDIENCE[difficulty] ?? "";

/**
 * The players are everywhere. Without this the models wrote for people in the
 * United States: on 2026-12-31 about a quarter of Sports was baseball, American
 * football, basketball and ice hockey against 4% cricket, and 29% of Politics
 * was about the United States.
 */
export const WORLD_AUDIENCE =
  "The players live all over the world, for example in Dhaka, Lagos, London, São Paulo, Manila and Chicago. Judge the difficulty for all of them, not for people in one country. Ask about things known beyond one country, take examples from different continents, and avoid knowledge that needs having grown up in one country (its domestic politics, laws, schools, shops, local leagues or local geography) unless the subject is famous around the world.";
const NAMING = 'Call association football "football", never "soccer", and call the American sport "American football".';

function genPrompt(spec: GenSpec): string {
  return [
    `You are a trivia question author for a quiz game.`,
    `Write ${spec.count} multiple-choice trivia questions about ${spec.interest} at ${spec.difficulty} difficulty${spec.theme ? `, themed around ${spec.theme}` : ""}.`,
    audience(spec.difficulty),
    WORLD_AUDIENCE,
    NAMING,
    `Respond with a JSON array of ${spec.count} objects. Each object must have exactly these fields:`,
    `"interest" set to the exact string "${spec.interest}";`,
    `"difficulty" set to the exact string "${spec.difficulty}";`,
    `"question" (the question text);`,
    `"correctAnswer" (the single, unambiguous correct answer);`,
    `"wrongAnswers" (an array of exactly 3 plausible but clearly incorrect options, none equal to the correct answer: the same kind of thing as the correct answer, believable to someone guessing, never silly or joke options, and none that could be argued correct);`,
    `"explanation" (a brief note on why the correct answer is right).`,
    `Provide the JSON array as your answer.`,
  ].filter(Boolean).join(" ");
}

function verifyPrompt(c: RawCandidate): string {
  return [
    `You are fact-checking a trivia question for a quiz game.`,
    `Question: "${c.question}"`,
    `Proposed correct answer: "${c.correctAnswer}".`,
    `Other options offered: ${c.wrongAnswers.join(", ")}.`,
    `Assess whether the proposed correct answer is factually correct and the only correct option, the other options are clearly incorrect and are not silly or joke options, and the item fits the ${c.interest} category at ${c.difficulty} difficulty.`,
    audience(c.difficulty),
    WORLD_AUDIENCE,
    `Do not approve a question that is fair only for people from one country. Respond with a JSON array containing one object with these fields: "approve" (boolean), "confidence" (a number from 0 to 1), and "issues" (an array of strings describing any problems you found).`,
  ].join(" ");
}

// Accuracy-only re-verification (used to triage the pending_review queue).
// Deliberately tells the model to IGNORE difficulty — the original verify flags
// tier mismatches as rejections, which wrongly held back factually-fine items.
// This judges ONLY: is the answer correct, and is it the single unambiguous
// correct option (no distractor is also arguably correct)?
function accuracyVerifyPrompt(c: RawCandidate): string {
  return [
    `You are fact-checking a multiple-choice trivia question for ACCURACY ONLY. Ignore difficulty level entirely.`,
    `Question: "${c.question}"`,
    `Proposed correct answer: "${c.correctAnswer}".`,
    `Other options: ${c.wrongAnswers.join(", ")}.`,
    `Approve ONLY if the proposed answer is factually correct AND it is unambiguously the single correct option — i.e. none of the other options is also correct or arguably correct. Do not consider whether the question is easy or hard.`,
    `Respond with a JSON array containing one object with these fields: "approve" (boolean), "confidence" (a number from 0 to 1), and "issues" (an array of strings describing any factual or ambiguity problems).`,
  ].join(" ");
}

function toVerdict(v: Partial<Verdict> | undefined): Verdict {
  return {
    approve: !!v?.approve,
    confidence: typeof v?.confidence === "number" ? v.confidence : 0,
    issues: Array.isArray(v?.issues) ? v.issues : [],
  };
}

// Agentic CLIs intermittently return unparseable output (a refusal, reasoning-
// only, or an agentic detour). Run the prompt and parse; on ANY failure, try
// once more before giving up — a single retry recovers most transient misses.
// Note: the retry is unconditional (it can't tell a transient miss from a hard
// refusal), so a persistently-failing call costs two full CLI invocations. That
// is acceptable for this local, dev-only generation path.
async function runAndParse<T>(runner: CliRunner, prompt: string, unwrap: (s: string) => string, parse: (s: string) => T): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    try { return parse(unwrap(await runner(prompt))); }
    catch (e) { lastErr = e; }
  }
  throw lastErr;
}

function makeProvider(name: string, runner: CliRunner, unwrap: (s: string) => string, maxConcurrent: number): QuestionProvider {
  // All CLI calls for this provider pass through one limiter, so generation and
  // verification share a single per-provider in-flight cap.
  const gate = createLimiter(maxConcurrent);
  const limited: CliRunner = (prompt) => gate(() => runner(prompt));
  return {
    name,
    async generate(spec) {
      return runAndParse(limited, genPrompt(spec), unwrap, (s) => extractJsonArray<RawCandidate>(s));
    },
    async verify(candidate) {
      const v = await runAndParse(limited, verifyPrompt(candidate), unwrap, (s) => extractJsonArray<Verdict>(s)[0]);
      return toVerdict(v);
    },
    async verifyAccuracy(candidate) {
      const v = await runAndParse(limited, accuracyVerifyPrompt(candidate), unwrap, (s) => extractJsonArray<Verdict>(s)[0]);
      return toVerdict(v);
    },
  };
}

function claudeUnwrap(stdout: string): string {
  try { const env = JSON.parse(stdout); if (env && typeof env.result === "string") return env.result; } catch { /* not an envelope */ }
  return stdout;
}
const codexUnwrap = (s: string) => s;

// `opts` lets a caller pin a specific Claude model + provider name + in-flight
// cap, so two Claude providers on DIFFERENT models can run side by side (e.g. the
// "claude-dual" topology: Sonnet authors, Opus validates). Defaults preserve the
// single-provider behavior (model = AI_CLAUDE_MODEL, name "claude").
export function makeClaudeProvider(
  runner?: CliRunner,
  opts?: { model?: string; name?: string; maxConcurrent?: number },
): QuestionProvider {
  const model = opts?.model ?? AI_CLAUDE_MODEL;
  const args = ["-p", "--output-format", "json", ...(model ? ["--model", model] : [])];
  return makeProvider(opts?.name ?? "claude", runner ?? spawnRunner("claude", args), claudeUnwrap, opts?.maxConcurrent ?? AI_CLAUDE_CONCURRENCY);
}
export function makeCodexProvider(runner?: CliRunner): QuestionProvider {
  // read-only sandbox: codex exec is an agentic coder; without this it may take
  // filesystem detours instead of just answering. We only want text back.
  // --model is omitted unless explicitly configured (account-specific support).
  const args = ["exec", "--sandbox", "read-only", ...(AI_CODEX_MODEL ? ["--model", AI_CODEX_MODEL] : [])];
  return makeProvider("gpt", runner ?? spawnRunner("codex", args), codexUnwrap, AI_CODEX_CONCURRENCY);
}
