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
  /** Accuracy-only re-verification (ignores difficulty); used to triage the
   *  pending_review queue. Optional so non-CLI providers needn't implement it. */
  verifyAccuracy?(candidate: RawCandidate): Promise<Verdict>;
}
