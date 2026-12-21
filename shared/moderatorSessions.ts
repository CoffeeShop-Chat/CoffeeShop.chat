export const inactivityDays = 60;
export const inactivityWarningDays = 7;

export const sessionActions = [
  "revoke",
  "revoke_all",
  "suspend",
  "restore",
] as const;
export type SessionAction = (typeof sessionActions)[number];
export type ModeratorSession = {
  id: string;
  device: string | null;
  createdAt: string;
  verifiedAt: string | null;
  lastSeenAt: string | null;
  lastInteractionAt: string | null;
  expiresAt: string;
};
export type ModeratorSessionsRow = {
  id: string;
  username: string;
  suspendedAt: string | null;
  suspendedForInactivity: boolean;
  reviewOverdue: boolean;
  lastActivity: string | null;
  inactivityDeadline: string | null;
  warning: boolean;
  warningSent: boolean;
  revision: string | null;
  sessions: ModeratorSession[];
};
export type SessionEvent = {
  id: string;
  username: string;
  actor: string;
  action: SessionAction;
  at: string;
  count: number;
  reason: string;
};
export type SessionOverview = {
  items: ModeratorSessionsRow[];
  warningMailEnabled: boolean;
  events: SessionEvent[];
};
