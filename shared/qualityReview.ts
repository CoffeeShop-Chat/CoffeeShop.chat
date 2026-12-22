export const qualityActions = [
  "dismiss",
  "warn_user",
  "restrict_user",
  "suspend_user",
  "ban_user",
  "delete_post",
  "review",
  "insufficient",
] as const;
export type QualityAction = (typeof qualityActions)[number];
export const qualityLabels: Record<QualityAction, string> = {
  dismiss: "Dismiss",
  warn_user: "Warning",
  restrict_user: "72-hour restriction",
  suspend_user: "7-day suspension",
  ban_user: "Permanent ban",
  delete_post: "Remove post",
  review: "Close without removing the post",
  insufficient: "Insufficient evidence",
};
export const qualityReasons = {
  lifted: "Ban or suspension lifted",
  override: "Permanent ban outside guidance",
  evidence: "No recorded view of all available evidence",
  sample: "Random sample",
};
export const qualityStages = [
  "pending",
  "escalated",
  "approved",
  "closed",
] as const;
export type QualityStage = (typeof qualityStages)[number];
export const qualityStageLabels: Record<QualityStage, string> = {
  pending: "Independent review",
  escalated: "Super admin review",
  approved: "Approved follow-up",
  closed: "Completed",
};
export type QualityItem = {
  id: string;
  kind: "user" | "post";
  stage: QualityStage;
  followUp?: {
    owner: string | null;
    dueAt: string;
    overdue: boolean;
    mine: boolean;
  };
};
export type QualityPage = {
  items: QualityItem[];
  more: boolean;
  counts: Record<QualityStage, number>;
};
export type QualityEvidence = {
  subject: boolean;
  type: string;
  content: string;
};
export type QualityDetail = QualityItem & {
  viewId: string;
  reasons: string[];
  comment: string | null;
  evidence: QualityEvidence[];
  changes?: {
    at: string;
    event: "withdraw" | "reassign";
    actor: string | null;
    owner: string | null;
    note: string;
    instruction: string | null;
  }[];
  owners?: { id: string; username: string; canBan?:boolean }[];
  options?: CorrectionKind[];
  correction?: Correction;
  task?: { instruction: string; username: string | null };
  result?: {
    original: QualityAction;
    selection: keyof typeof qualityReasons;
    assessment: QualityAction;
    rationale: string;
    account: { id: string; username: string } | null;
    reportId: string | null;
    resolution: string | null;
    instruction: string | null;
    completion: string | null;
    priorResolution: {
      resolution: string;
      instruction: string;
      completion: string | null;
    } | null;
  };
};
export function choicesFor(
  kind: QualityItem["kind"],
  hasMaterial: boolean
): QualityAction[] {
  if (!hasMaterial) return ["insufficient"];
  return kind === "post"
    ? ["dismiss", "review", "delete_post", "insufficient"]
    : [
        "dismiss",
        "warn_user",
        "restrict_user",
        "suspend_user",
        "ban_user",
        "insufficient",
      ];
}

export const correctionKinds = [
  "lift",
  "ban",
  "suspend",
  "remove",
  "addendum",
] as const;
export type CorrectionKind = (typeof correctionKinds)[number];
export const correctionLabels: Record<CorrectionKind, string> = {
  lift: "Lift this ban or suspension",
  ban: "Apply a permanent ban",
  suspend: "Apply a 7-day suspension",
  remove: "Remove this post",
  addendum: "Add a case note only",
};
export type Correction = {
  kind: CorrectionKind | null;
  ownerId: string | null;
  owner: string | null;
  mine: boolean;
  approvedAt: string;
  approvedBy: string | null;
  dueAt: string;
  overdue: boolean;
  executedAt: string | null;
  executedBy: string | null;
  verifiedAt: string | null;
  verifiedBy: string | null;
  matches: boolean;
  outdated: boolean;
  addendum: string | null;
  postId: string | null;
};
