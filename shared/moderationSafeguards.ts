export const bulkApprovalThreshold = 10;
export const evidencePurposes = {
  handoff: "Covering a case handoff",
  safety: "Checking a related safety incident",
  appeal: "Investigating an appeal",
  audit: "Checking a moderation decision",
} as const;
export const evidenceRequired =
  "Select a reason to open evidence outside your assignment.";
export const conflictMessage =
  "A different moderator must handle this case because of a personal connection.";
export const approvalKinds = {
  bulk: "Bulk ban",
  child_lift: "Child-safety unban",
  emergency: "Emergency hold review",
} as const;
export type ApprovalKind = keyof typeof approvalKinds;
export type ApprovalItem = {
  id: string;
  kind: ApprovalKind;
  requester: string;
  count: number;
  createdAt: string;
  expiresAt: string;
};
export type ApprovalDetail = ApprovalItem & {
  viewId: string;
  reason: string;
  targets: { id: string; username: string }[];
  banReason: string | null;
  active: boolean;
};
