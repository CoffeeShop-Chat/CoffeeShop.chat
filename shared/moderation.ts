import type { Pause } from "./incident";

export const contactLimitReason = "Repeated inappropriate contact under review";
export function isContactCase(report: {contextType: string; reasons: string[]}) {
  return (report.contextType === "auto" &&
    ["safety: grooming_review","safety: grooming","safety: exploitation"].includes(report.reasons[0])) ||
    (report.contextType === "conversation" && report.reasons.includes("Inappropriate contact with minors"));
}

export type ContactReview = {
  conversations: number;
  ageQuestions: number;
  limitedUntil: string | null;
  used: boolean;
  related: {id: string; opened: string; automatic: boolean; used: boolean}[];
};

export const evasionReason = "Possible ban evasion";
export function isEvasionCase(report: {contextType: string; reasons: string[]}) {
  return report.contextType === "auto" && report.reasons[0] === evasionReason;
}
export type EvasionReview = {
  username: string;
  bannedAt: string;
  limitUntil: string | null;
};

export function isAgeConcern(report: {contextType:string; reasons:string[]}) {
  if (report.contextType === "auto") {
    return ["safety: age_disclosure", "safety: age_review"].includes(report.reasons[0]);
  }
  return ["profile", "conversation"].includes(report.contextType) &&
    report.reasons.includes("Suspected underage account");
}

export type AgeCheckStatus = {
  state: string;
  message: string;
  canStart: boolean;
  canRefresh: boolean;
};

export function isHoldCase(report: {contextType:string; reasons:string[]}) {
  return report.contextType === "auto" &&
    ["safety: age_disclosure","safety: exploitation","safety: grooming"].includes(report.reasons[0]);
}

export const deadlineFilters = ["all", "soon", "overdue", "attention", "mine"] as const;
export type DeadlineFilter = typeof deadlineFilters[number];
export const caseWorkActions = ["claim", "renew", "release", "escalate"] as const;
export type CaseWorkAction = typeof caseWorkActions[number];
export type CaseWork = {
  conflict?: boolean;
  emergencyEligible?: boolean;
  owner: string | null;
  mine: boolean;
  until: string | null;
  secondReview: boolean;
  requestedByMe: boolean;
  canEscalate: boolean;
};
export type CaseActivity = {
  actor: string;
  event: string;
  at: string;
};
export const confirmedHistoryDays = 90;
export const repeatCaseThreshold = 2;
export type QueueItem = {
  claimed: boolean;
  mine: boolean;
  secondReview: boolean;
  needsAttention: boolean;
  id: string;
  kind: "profile" | "conversation" | "auto" | "pilot" | "post";
  priority: "urgent" | "high" | "standard";
  opened: string;
  dueAt: string;
  deadline: "on_track" | "soon" | "overdue";
  repeated?: boolean;
  confirmedCount?: number;
};
export type DeadlineCounts = { overdue: number; soon: number };
export type Counts = DeadlineCounts & { mine:number; attention: number; pending: number; urgent: number; high: number; opened: number; closed: number };
export const flagAssessments = ["confirmed", "false_positive"] as const;
export type FlagAssessment = typeof flagAssessments[number];
export type FlagQuality = { confirmed: number; falsePositives: number; unassessed: number };
export type TimelineEvent = {
  confirmedAction: "warn" | "restrict" | "suspend" | "ban" | "delete_post" | null;
  key: string;
  at: string;
  event: "opened" | "dismissed" | "reviewed" | "warn" | "restrict" | "ban" | "unban" | "age_review" | "escalate";
  caseId: string | null;
  dueAt: string | null;
  deadline: QueueItem["deadline"] | null;
  priority: QueueItem["priority"] | null;
  category: string | null;
  automatic: boolean;
  status: "pending" | "reviewed" | "dismissed" | null;
  expiresAt: string | null;
};
export type AccountTimeline = {
  confirmedCount: number;
  current: {
    banned: boolean;
    banUntil: string | null;
    paused: boolean;
    restrictedUntil: string | null;
  };
  events: TimelineEvent[];
  next: string | null;
};
export type ModerationOverview = {
  appeals: number;
  flagQuality: FlagQuality;
  counts: Counts;
  oldest: QueueItem | null;
  items: QueueItem[];
  pauses: Pause[];
  mailEnabled: boolean;
  reviewEnabled: boolean;
  lastDelivery: string | null;
};
