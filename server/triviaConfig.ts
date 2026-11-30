// server/triviaConfig.ts
// Tunable trivia-pool constants (env-overridable).
import { intEnv } from './envConfig';

// Coverage floor: warn when an (interest × difficulty) cell has fewer than this.
export const MIN_PER_CELL = intEnv('TRIVIA_MIN_PER_CELL', 20);

// ── Session lifecycle ─────────────────────────────────────────────────────
// A TriviaBot game session idle for longer than this is auto-completed (marked
// status='expired') by the 5-minute sweep in server/index.ts. Kept at 24h (not
// 1h) so an answer arriving hours after the question — a common async-play
// pattern — is still scored against the live session. The bot's "round expired"
// reply interpolates SESSION_IDLE_HOURS so the copy can never drift from the
// actual window.
export const SESSION_IDLE_HOURS = intEnv('TRIVIA_SESSION_IDLE_HOURS', 24);
export const SESSION_IDLE_MS = SESSION_IDLE_HOURS * 60 * 60 * 1000;

// Per-difficulty coverage floors. Each defaults to MIN_PER_CELL so the uniform
// behaviour is unchanged unless overridden — set the three independently to
// target a difficulty ratio (e.g. easy=300, medium=200, hard=100 → a 3:2:1
// pool). A cell is "thin" (and gets generation) when it sits below the floor
// for its own difficulty. A floor of 0 means that difficulty is never thin
// (i.e. leave it untouched).
export const FLOOR_BY_DIFFICULTY: Record<string, number> = {
  easy: intEnv('TRIVIA_FLOOR_EASY', MIN_PER_CELL),
  medium: intEnv('TRIVIA_FLOOR_MEDIUM', MIN_PER_CELL),
  hard: intEnv('TRIVIA_FLOOR_HARD', MIN_PER_CELL),
};

// ── AI generation (Phase 2) ──────────────────────────────────────────────
// Confidence (0–1) both verifiers must meet for auto-publish; below → review queue.
export const AI_PUBLISH_CONFIDENCE = (() => {
  const raw = process.env.AI_PUBLISH_CONFIDENCE;
  const n = raw ? parseFloat(raw) : NaN;
  return Number.isFinite(n) ? n : 0.85;
})();

// Candidates to request per (interest × difficulty) cell per generation run.
export const AI_BATCH_PER_CELL = intEnv('AI_BATCH_PER_CELL', 10);

// Outer fan-out cap for a generation batch (generation + verification are
// fanned out via mapLimit). Kept ≥ the sum of the per-provider caps so the
// per-provider limiters below are the real constraint, not this.
export const AI_CONCURRENCY = intEnv('AI_CONCURRENCY', 12);

// Per-provider in-flight CLI caps. The subscription CLIs differ in throughput /
// rate ceilings, so each self-throttles independently (e.g. 6 Claude + 3 Codex).
export const AI_CLAUDE_CONCURRENCY = intEnv('AI_CLAUDE_CONCURRENCY', 6);
export const AI_CODEX_CONCURRENCY = intEnv('AI_CODEX_CONCURRENCY', 3);

// Optional model overrides for the generation CLIs. Default empty → each CLI
// uses its account's default model (availability is account-specific; e.g.
// 'gpt-5.1-codex' is rejected on a ChatGPT-account Codex). Set only to pin a
// specific, supported model.
export const AI_CLAUDE_MODEL = process.env.AI_CLAUDE_MODEL || '';
export const AI_CODEX_MODEL = process.env.AI_CODEX_MODEL || '';
