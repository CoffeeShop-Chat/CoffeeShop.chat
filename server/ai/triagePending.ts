import type { Verdict } from "./classify";

export type TriageDecision = "publish" | "reject" | "keep";

/** Min per-model confidence for an approval to count toward publishing. Shared
 * so the codex-validated cross-verify sweep stays in lockstep with triage. */
export const TRIAGE_MIN_CONF = 0.75;

/**
 * Decide the fate of a pending_review question from two fresh ACCURACY-ONLY
 * verdicts (difficulty ignored upstream):
 *   - both reject                  → "reject" (a confirmed accuracy/ambiguity defect)
 *   - both approve, both ≥ minConf → "publish"
 *   - anything else (split, or low-confidence approval) → "keep" for a human
 * Conservative by design: only unanimous signals move a question.
 */
export function triageDecision(a: Verdict, b: Verdict, minConf = TRIAGE_MIN_CONF): TriageDecision {
  if (!a.approve && !b.approve) return "reject";
  if (a.approve && b.approve && a.confidence >= minConf && b.confidence >= minConf) return "publish";
  return "keep";
}
