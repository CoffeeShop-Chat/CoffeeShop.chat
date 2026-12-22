import { z } from "zod";

export const staffRules = {
  evidence: {
    title: "Evidence access outside assignments",
    window: "1 hour",
    unit: "distinct reports",
  },
  reversals: {
    title: "Manual reversals of one moderator’s bans",
    window: "24 hours",
    unit: "distinct accounts",
  },
  volume: {
    title: "Rapid individual bans",
    window: "15 minutes",
    unit: "distinct accounts",
  },
  repeated: {
    title: "Repeated actions on one account",
    window: "7 days",
    unit: "actions",
  },
  dismissals: {
    title: "Urgent reports dismissed",
    window: "7 days",
    unit: "dismissals",
  },
  conflict: {
    title: "Possible personal connection",
    window: "24 hours",
    unit: "decisions",
  },
  exports: {
    title: "Frequent security audit exports",
    window: "1 hour",
    unit: "exports",
  },
  permissions: {
    title: "Permission changes across moderators",
    window: "30 minutes",
    unit: "distinct moderators",
  },
  requests: {
    title: "Repeated sensitive access requests",
    window: "24 hours",
    unit: "requests",
  },
} as const;
export type StaffRule = keyof typeof staffRules;
export const limits = {
  evidence: {
    label: "Evidence reports in 1 hour",
    min: 2,
    max: 100,
    initial: 5,
  },
  reversals: {
    label: "Manual reversals in 24 hours",
    min: 2,
    max: 50,
    initial: 3,
  },
  volume: {
    label: "Individual bans in 15 minutes",
    min: 2,
    max: 100,
    initial: 10,
  },
  repeated: {
    label: "Actions on one account in 7 days",
    min: 2,
    max: 100,
    initial: 4,
  },
  share: {
    label: "Minimum share of actions (%)",
    min: 10,
    max: 100,
    initial: 40,
  },
  minimum: {
    label: "Minimum urgent decisions in 7 days",
    min: 5,
    max: 500,
    initial: 10,
  },
  dismissals: {
    label: "Urgent dismissal rate (%)",
    min: 50,
    max: 100,
    initial: 80,
  },
  conflict: {
    label: "Decisions with prior contact in 24 hours",
    min: 1,
    max: 20,
    initial: 1,
  },
  exports: {
    label: "Security audit exports in 1 hour",
    min: 2,
    max: 50,
    initial: 3,
  },
  permissions: {
    label: "Moderators with permission changes in 30 minutes",
    min: 2,
    max: 50,
    initial: 5,
  },
  requests: {
    label: "Sensitive access requests in 24 hours",
    min: 2,
    max: 50,
    initial: 3,
  },
} as const;
export type StaffThresholds = Record<keyof typeof limits, number>;
export const thresholdKeys = Object.keys(limits) as (keyof StaffThresholds)[];
export const defaultThresholds = Object.fromEntries(
  thresholdKeys.map((k) => [k, limits[k].initial])
) as StaffThresholds;
export const thresholdSchema = z
  .object(
    Object.fromEntries(
      thresholdKeys.map((k) => [
        k,
        z.number().int().min(limits[k].min).max(limits[k].max),
      ])
    ) as Record<keyof StaffThresholds, z.ZodNumber>
  )
  .strict();

export const staffOutcomes = {
  expected: "Activity explained",
  inconclusive: "Inconclusive",
  addressed: "Concern addressed",
};
export type StaffOutcome = keyof typeof staffOutcomes;
export type StaffAlert = {
  id: string;
  moderator: string;
  rule: StaffRule;
  count: number;
  total: number | null;
  threshold: string;
  openedAt: string;
  lastAt: string;
  closedAt: string | null;
};
export type StaffAlertQueue = {
  items: StaffAlert[];
  more: boolean;
  open: number;
  thresholds: StaffThresholds;
};
export type StaffAlertDetail = StaffAlert & {
  viewId: string;
  outcome: StaffOutcome | null;
  note: string | null;
  reviewedBy: string | null;
  events: {
    at: string;
    label: string;
    account: string | null;
    accountId: string | null;
    caseId: string | null;
    source: string;
    issuer: string | null;
    staffTarget: string | null;
    exportRows: number | null;
  }[];
};
