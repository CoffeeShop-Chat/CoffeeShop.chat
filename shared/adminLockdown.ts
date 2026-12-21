import type {
  FollowUpCounts,
  ReviewTrendAlert,
  TrendSettings,
} from "./incidentFollowUps";
export const acknowledgmentMinutes = 15;
export const spikeLimit = 10;
export const spikeWindowSeconds = 60;
export const spikeCooldownMinutes = 15;
export const lockdownTitles = {
  start: "Emergency lockdown started",
  extend: "Emergency lockdown extended",
  end: "Emergency lockdown ended early",
  expired: "Emergency lockdown expired",
  spike: "Spike in blocked requests",
};
export type LockdownAlert = {
  id: string;
  kind: keyof typeof lockdownTitles;
  occurredAt: string;
  deadline: string | null;
};

export const lockdownMinutes = [15, 60, 240] as const;
export type LockdownAction = "start" | "extend" | "end";
export type LockdownStatus = {
  active: boolean;
  alerts: (LockdownAlert & {
    acknowledgedAt: string | null;
    acknowledgedBy: string | null;
  })[];
  pendingAlerts: {
    total: number;
    items: {
      id: string;
      kind: "start" | "spike";
      occurredAt: string;
      dueAt: string;
      overdue: boolean;
    }[];
  };
  mailEnabled: boolean;
  reviewTrendAlert: ReviewTrendAlert | null;
  trendSettings: TrendSettings;
  followUps: FollowUpCounts;
  incidentId: string | null;
  revision: string | null;
  until: string | null;
  changedAt: string | null;
  changedBy: string | null;
  sessionsEnded: number;
  sessions: number;
  pending: number;
};

export const blockedActions = {
  login: "Moderator sign-ins",
  export: "Security audit exports",
  access: "Moderator access and sessions",
  decisions: "Approval decisions",
  users: "Member and case changes",
  other: "Other admin changes",
};
export type BlockedAction = keyof typeof blockedActions;

export const recoveryActions = {
  suspend: "Moderator suspensions",
  revoke: "Session revocations",
  concern: "Sign-ins flagged for investigation",
  expected: "Sign-ins marked as expected",
  credentials: "Password and two-step changes",
  pause: "Feature pauses",
  hold: "Emergency holds placed",
  confirmed: "Emergency holds confirmed",
  released: "Emergency holds released",
};
export type IncidentReport = {
  id: string;
  startedAt: string;
  startedBy: string | null;
  until: string;
  endedAt: string | null;
  endedBy: string | null;
  state: "active" | "expired" | "released";
  extensions: number;
  moderators: number;
  sessions: number;
  pending: number;
  blocked: Partial<Record<BlockedAction, number>>;
  recovery: Partial<Record<keyof typeof recoveryActions, number>>;
};
export type IncidentPage = { report: IncidentReport | null; more: boolean };
