import { z } from "zod";

export type FollowUpCounts = {
  open: number;
  overdue: number;
  unassigned: number;
  awaitingReview: number;
  withoutReviewer: number;
  escalatedForYou: number;
};

export type ShortageLevel = "warning" | "critical" | "recovered";
export type ShortageNotice = ShortageLevel | "escalation";
export type ShortageEvent = {
  level: ShortageLevel;
  escalated: boolean;
  startedAt: string;
  occurredAt: string;
  eligible: number;
  sentAt: string[];
};

export type EmergencyStage = "alert" | "reminder" | "recovery";
export type EmergencyStatus = "unset" | "invalid" | "mailDisabled" | "ready";
export type ReviewerEmergency = {
  startedAt: string;
  restoredAt: string | null;
  notices: {
    stage: EmergencyStage;
    sentAt: string | null;
    failures: number;
    lastFailedAt: string | null;
  }[];
};

export const emergencyTestMinutes = 15;
export const emergencyTestDays = 30;
export const receiptMinutes = 30;
export const receiptAttemptLimit = 5;
export const receiptPattern = /^RCPT(?:[- ]?[A-HJ-NP-Z2-9]{4}){4}$/i;
export type EmergencyTestHealth = {
  lastAlertAcceptedAt: string | null;
  lastAlertFailedAt: string | null;
  lastConfirmedAt: string | null;
  lastTestAcceptedAt: string | null;
  lastTestFailedAt: string | null;
  due: boolean;
  retryAt: string | null;
  tests: {
    startedAt: string;
    finishedAt: string | null;
    administrator: string | null;
    id: string;
    receiptExpiresAt: string | null;
    attemptsRemaining: number | null;
    confirmedAt: string | null;
    confirmedBy: string | null;
    outcome: "accepted" | "failed" | "unconfirmed" | "confirmed" | "expired" | "locked";
  }[];
};

export type ReviewerReadiness = {
  asOf: string;
  pending: number;
  blocked: number;
  atRisk: number;
  emergencyHealth: EmergencyTestHealth;
  emergencyStatus: EmergencyStatus;
  emergencies: ReviewerEmergency[];
  shortages: ShortageEvent[];
  staffMailEnabled: boolean;
  reviewers: {
    username: string;
    mine: boolean;
    solePending: number;
    soleUpcoming: number;
    owned: number;
  }[];
};

export const reviewPageSize = 5;
export const reviewerUnavailable = "REVIEWER_UNAVAILABLE";
export const turnaroundPeriods = ["7", "30", "90"] as const;
export const longReviewHours = 24;
export const reviewQueues = [
  "atRisk",
  "pending",
  "escalated",
  "uncovered",
  "slowApprovals",
  "repeated",
] as const;
export type ReviewQueue = (typeof reviewQueues)[number];
export type ReviewPeriod = (typeof turnaroundPeriods)[number];
export type CoverageTotals = {
  coveredSeconds: number;
  blockedSeconds: number;
  untrackedSeconds: number;
  gapCount: number;
};
export type CoverageHistory = CoverageTotals & {
  trackedFrom: string | null;
  gaps: { startedAt: string; endedAt: string | null }[];
};
export const coverageGapLimit = 20;
export const reviewTrendWeeks = 8;
export const weeklyReviewMetrics = ["decisions", "blocked", "waits"] as const;
export type WeeklyReviewMetric = (typeof weeklyReviewMetrics)[number];
export type WeeklyReview = Omit<CoverageTotals, "gapCount"> & {
  id: string;
  taskId: string;
  revision: string;
  action: string;
  submissionNumber: number;
  submittedAt: string;
  // Decision as of the end of this UTC week, including the full wait.
  decision: FollowUpReview["decision"];
  decisionSeconds: number | null;
};
export type WeeklyReviewPage = { items: WeeklyReview[]; more: boolean };
export type ReviewWeek = Omit<CoverageTotals, "gapCount"> & {
  weekStart: string;
  decisions: number;
  medianSeconds: number | null;
  blockedShare: number | null;
};
export const trendLimits = {
  decisions: [1, 100],
  increasePercent: [1, 500],
  increaseHours: [0, 168],
  coverageWeeks: [2, reviewTrendWeeks],
  blockedPercent: [0, 100],
} as const;
const bound = ([min, max]: readonly [number, number]) =>
  z.number().int().min(min).max(max);
export const trendThresholdSchema = z
  .object({
    decisions: bound(trendLimits.decisions),
    increasePercent: bound(trendLimits.increasePercent),
    increaseHours: bound(trendLimits.increaseHours),
    coverageWeeks: bound(trendLimits.coverageWeeks),
    blockedPercent: bound(trendLimits.blockedPercent),
  })
  .strict();
export type TrendThresholds = z.infer<typeof trendThresholdSchema>;
export type TrendSettings = {
  revision: string | null;
  thresholds: TrendThresholds;
};
export const trendHistoryPageSize = 5;
export type TrendChange = {
  id: string;
  at: string;
  administrator: string | null;
  rollbackOf: string | null;
  before: TrendThresholds;
  after: TrendThresholds;
};
export type TrendHistoryPage = {
  items: (TrendChange | null)[];
  revision: string | null;
  more: boolean;
};
export const trendThresholds: TrendThresholds = {
  decisions: 3,
  increasePercent: 25,
  increaseHours: 1,
  coverageWeeks: 2,
  blockedPercent: 0,
};
export type ReviewTrendAlert = {
  weekStart: string;
  slower: boolean;
  recurringGaps: boolean;
};

export type TrendSample = Pick<
  ReviewWeek,
  "weekStart" | "decisions" | "medianSeconds" | "blockedShare"
>;
export type TrendEvaluation = {
  slower: boolean | null;
  recurringGaps: boolean | null;
};

// Null means the rule lacks comparable data. The live worker only alerts
// on positive signals, while the preview can explain a missing comparison.
export function evaluateReviewTrend(
  weeks: TrendSample[],
  thresholds: TrendThresholds
): TrendEvaluation {
  const previous = weeks.at(-2);
  const latest = weeks.at(-1);
  const weekMs = 7 * 86400000;
  if (
    !previous ||
    !latest ||
    Date.parse(latest.weekStart) - Date.parse(previous.weekStart) !== weekMs
  )
    return { slower: null, recurringGaps: null };
  const before = previous.medianSeconds;
  const after = latest.medianSeconds;
  const slower =
    before !== null &&
    before > 0 &&
    after !== null &&
    previous.decisions >= thresholds.decisions &&
    latest.decisions >= thresholds.decisions
      ? after - before >= thresholds.increaseHours * 3600 &&
        (after - before) * 100 >= before * thresholds.increasePercent
      : null;
  const recent = weeks.slice(-thresholds.coverageWeeks);
  const recurringGaps =
    recent.length === thresholds.coverageWeeks &&
    recent.every(
      (week, index) =>
        week.blockedShare !== null &&
        Date.parse(latest.weekStart) - Date.parse(week.weekStart) ===
          (recent.length - 1 - index) * weekMs
    )
      ? recent.every(
          ({ blockedShare }) =>
            blockedShare !== null &&
            blockedShare > 0 &&
            blockedShare >= thresholds.blockedPercent / 100
        )
      : null;
  return { slower, recurringGaps };
}

export function reviewTrendAlert(
  weeks: ReviewWeek[],
  thresholds = trendThresholds
): ReviewTrendAlert | null {
  const { slower, recurringGaps } = evaluateReviewTrend(weeks, thresholds);
  return slower || recurringGaps
    ? {
        weekStart: weeks.at(-1)!.weekStart,
        slower: !!slower,
        recurringGaps: !!recurringGaps,
      }
    : null;
}

export type ReviewTurnaround = {
  asOf: string;
  days: number;
  pending: number;
  longPending: number;
  overdue: number;
  oldestSeconds: number | null;
  approvals: number;
  slowApprovals: number;
  changes: number;
  repeated: number;
  medianSeconds: number | null;
  medianApprovalSeconds: number | null;
  pendingCoverage: CoverageTotals;
  decisionCoverage: CoverageTotals;
  weeks: ReviewWeek[];
  trendBaseline: TrendSample[];
};

export type FollowUpReview = {
  id: string;
  submittedAt: string;
  submittedBy: string | null;
  outcome: string;
  decision: "approve" | "changes" | null;
  reviewedAt: string | null;
  reviewedBy: string | null;
  note: string | null;
};

export type FollowUpReviewPage = {
  items: (FollowUpReview & { coverage: CoverageHistory })[];
  more: boolean;
};

export type IncidentFollowUp = {
  id: string;
  revision: string;
  incidentId: string;
  incidentAt: string;
  action: string;
  highRisk: boolean;
  eligibleReviewers?: number;
  reviewSeconds?: number;
  changeRequests?: number;
  review:
    | (FollowUpReview & { canReview: boolean; withoutReviewer: boolean })
    | null;
  ownerId: string | null;
  owner: string | null;
  ownerEligible: boolean;
  mine: boolean;
  dueAt: string;
  overdue: boolean;
  createdBy: string | null;
  completedAt: string | null;
  completedBy: string | null;
  outcome: string | null;
};

export type FollowUpPage = {
  items: IncidentFollowUp[];
  owners: { id: string; username: string; mine: boolean }[];
  more: boolean;
};
