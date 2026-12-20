import type { EnforcementAction } from "./enforcement";

export const accountabilityWindows = ["7", "30", "90"] as const;
export type AccountabilityWindow = (typeof accountabilityWindows)[number];

export type ReviewMetrics = {
  closed: number;
  dismissed: number;
  evidenceCases: number;
  opened: number;
  guided: number;
  overrides: number;
  explained: number;
  decided: number;
  lifted: number;
};

export type DecisionGroup = {
  moderator: string | null;
  category: string;
  recommended: EnforcementAction;
  applied: EnforcementAction;
  count: number;
};

export type Accountability = {
  asOf: string;
  days: AccountabilityWindow;
  totals: ReviewMetrics;
  moderators: (ReviewMetrics & { moderator: string | null })[];
  decisions: DecisionGroup[];
};
