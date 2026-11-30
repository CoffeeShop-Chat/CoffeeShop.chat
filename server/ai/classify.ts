import { AI_PUBLISH_CONFIDENCE } from "../triviaConfig";

export interface Verdict { approve: boolean; confidence: number; issues: string[]; }
export type Classification = { status: "published" | "pending_review"; source: string } | { drop: true };

export function classify(a: Verdict, b: Verdict): Classification {
  if (!a.approve && !b.approve) return { drop: true };
  const bothApprove = a.approve && b.approve;
  const highConf = a.confidence >= AI_PUBLISH_CONFIDENCE && b.confidence >= AI_PUBLISH_CONFIDENCE;
  if (bothApprove && highConf) return { status: "published", source: "ai:consensus" };
  return { status: "pending_review", source: "ai:consensus" };
}
